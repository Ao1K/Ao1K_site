import { cube3x3, GEOMETRY_3X3, INVERT_3X3, MIRROR_3X3, MOVES_3X3, ROTATE_3X3, ROTATIONS_3X3 } from '../../utils/parser/cube3x3';
import type { Layer3x3, Move3x3, Rotation3x3, TurnLayer3x3 } from '../../utils/parser/cube3x3';
import type { Amount } from '../../utils/parser';

const handLimits = { maxThumb: 2, minSpan: 1, maxSpan: 3, homeSpan: 2 } as const;
const RIGHT_HAND_LAYERS: ReadonlySet<Layer3x3> = new Set(['R', 'r']);
const ROLLABLE_LAYERS: ReadonlySet<Layer3x3> = new Set(['R', 'r', 'L', 'l']);

const rollableMoves: ReadonlySet<Move3x3> = new Set(MOVES_3X3.filter(move => ROLLABLE_LAYERS.has(cube3x3.layer(move))));

export const PENALTY_FEATURES = ['softRegrip', 'hardRegrip', 'overwork', 'roll', 'rotation', 'endRegrip'] as const;

export type PenaltyFeature = (typeof PENALTY_FEATURES)[number];

export type PenaltyCounts = Record<PenaltyFeature, number>;

export type PenaltyWeights = Record<PenaltyFeature, number>;

export const penaltyWeights: PenaltyWeights = {
  softRegrip: 1.8,
  hardRegrip: 6.8,
  overwork: 0.2,
  roll: 2,
  rotation: 4.4,
  endRegrip: 0.4,
};

const NO_PENALTIES: PenaltyCounts = { softRegrip: 0, hardRegrip: 0, overwork: 0, roll: 0, rotation: 0, endRegrip: 0 };

function penaltyCost(counts: PenaltyCounts, weights: PenaltyWeights) {
  return PENALTY_FEATURES.reduce((sum, feature) => sum + weights[feature] * counts[feature], 0);
}

export type GripPair = [number, number];

type RollAmount = 0 | 1 | 2;

type FingertrickEntry = {
  move: Move3x3;
  start: GripPair;
  discomfort: number | null;
  roll: RollAmount;
  category: string;
  csvRow: number;
};

type RingFace = 'F' | 'U' | 'B' | 'D';

type HandPart = 'thumb' | 'fingers';

type Hand = 'left' | 'right';

type Contact = { hand: Hand; part: HandPart; face: RingFace };

type ContactCondition = { hand: Hand; part: HandPart; faces: readonly RingFace[] };

type RequiredContact = {
  hand: Hand | null;
  part: HandPart;
  faces: readonly RingFace[];
  discomfort: number;
  when: readonly ContactCondition[];
};

type Block = { mover: { hand: Hand | null; part: HandPart | null } | null; when: ContactCondition[] };

type ContactRules = {
  contacts: ReadonlyMap<Move3x3, readonly RequiredContact[]>;
  blocks: ReadonlyMap<Move3x3, readonly Block[]>;
};

type MatrixMove = { category: string; nextHands: number; discomfort: number; roll: RollAmount; mover: LastMover };

type MatrixRegrip = { hand: Hand; softCategory: string; hardCategory: string; nextHands: number; weight: number };

type MatrixRotation = { category: string; discomfort: number; nextHands: number };

type FingertrickMatrix = {
  moves: ReadonlyMap<Move3x3, readonly (readonly MatrixMove[])[]>;
  regrips: readonly (readonly MatrixRegrip[])[];
  rotations: ReadonlyMap<Move3x3, readonly (readonly MatrixRotation[])[]>;
};

export type FingertrickTable = ContactRules & {
  entries: ReadonlyMap<Move3x3, readonly FingertrickEntry[]>;
  matrix: FingertrickMatrix;
};

type FingertrickStep = {
  category: string;
  grip: GripPair;
  span: GripPair;
  written: Move3x3 | null;
  discomfort: number;
  penalties: PenaltyCounts;
  cost: number;
};

export type FingertrickPath = {
  counts: Record<string, number>;
  steps: FingertrickStep[];
  discomfort: number;
  penalties: PenaltyCounts;
  cost: number;
};

type FingertrickFailure = { error: string; moveIndex: number; move: Move3x3 | null };

export type FramePolicy = 'faithful' | 'explore';

const LAST_MOVERS = [
  'none', 'left', 'right', 'both', 'leftFingers', 'rightFingers', 'leftFingersConcurrentNext', 'rightFingersConcurrentNext',
] as const;

type LastMover = (typeof LAST_MOVERS)[number];

const CONCURRENT_NEXT_MOVER: Readonly<Partial<Record<LastMover, LastMover>>> = {
  leftFingers: 'leftFingersConcurrentNext',
  rightFingers: 'rightFingersConcurrentNext',
};

type Hands = {
  leftThumb: number;
  leftSpan: number;
  rightThumb: number;
  rightSpan: number;
};

type Hold = Hands & {
  frame: number;
  lastMover: LastMover;
  leftLayerHold: number;
  rightLayerHold: number;
};

const GRIP_SHIFT_AXIS_INDEX: Readonly<Partial<Record<string, number>>> = { x: 0, y: 1 };
const LAYER_HOLD_DIGITS = 4;
const LAYER_HOLD_STATES = 3 ** LAYER_HOLD_DIGITS;
const NOT_HELD = 0;
const WIDE_HELD = 2;

type LayerUse = { sameSideDigit: number; oppositeSideDigit: number; kind: number };

function layerUseOf(move: Move3x3): LayerUse | null {
  if (cube3x3.isRotation(move)) return null;
  const { axis, layers } = GEOMETRY_3X3[cube3x3.layer(move)];
  const axisIndex = GRIP_SHIFT_AXIS_INDEX[axis];
  const outerLayer = layers.find(layer => layer !== 0);
  if (axisIndex === undefined || outerLayer === undefined) return null;
  const sameSideDigit = axisIndex * 2 + (outerLayer > 0 ? 0 : 1);
  return { sameSideDigit, oppositeSideDigit: sameSideDigit ^ 1, kind: layers.length };
}

const LAYER_USES: ReadonlyMap<Move3x3, LayerUse | null> = new Map(MOVES_3X3.map(move => [move, layerUseOf(move)]));

function layerHoldDigit(layerHold: number, digit: number) {
  return Math.floor(layerHold / 3 ** digit) % 3;
}

function needsGripShift(layerHold: number, use: LayerUse) {
  const sameSide = layerHoldDigit(layerHold, use.sameSideDigit);
  const oppositeSide = layerHoldDigit(layerHold, use.oppositeSideDigit);
  const outerLayersDiffer = sameSide !== NOT_HELD && sameSide !== use.kind;
  const middleLayerContested = use.kind === WIDE_HELD && oppositeSide === WIDE_HELD;
  return outerLayersDiffer || middleLayerContested;
}

function holdLayersFor(layerHold: number, use: LayerUse) {
  const sameSide = layerHoldDigit(layerHold, use.sameSideDigit);
  const oppositeSide = layerHoldDigit(layerHold, use.oppositeSideDigit);
  const releasedOppositeSide = use.kind === WIDE_HELD && oppositeSide === WIDE_HELD ? oppositeSide : 0;
  return layerHold + (use.kind - sameSide) * 3 ** use.sameSideDigit - releasedOppositeSide * 3 ** use.oppositeSideDigit;
}

const RIGHT_HAND_RING: readonly RingFace[] = ['F', 'U', 'B', 'D'];
const LEFT_HAND_RING: readonly RingFace[] = ['F', 'D', 'B', 'U'];
const OPPOSITE_RING_FACE: Readonly<Record<RingFace, RingFace>> = { F: 'B', B: 'F', U: 'D', D: 'U' };

function handContacts(hold: Hands): Contact[] {
  const ringFace = (ring: readonly RingFace[], position: number) => ring[((position % 4) + 4) % 4];
  return [
    { hand: 'left', part: 'thumb', face: ringFace(LEFT_HAND_RING, hold.leftThumb) },
    { hand: 'left', part: 'fingers', face: ringFace(LEFT_HAND_RING, hold.leftThumb + hold.leftSpan) },
    { hand: 'right', part: 'thumb', face: ringFace(RIGHT_HAND_RING, hold.rightThumb) },
    { hand: 'right', part: 'fingers', face: ringFace(RIGHT_HAND_RING, hold.rightThumb + hold.rightSpan) },
  ];
}

const NO_GRIP_SPAN: Readonly<Record<Hand, number>> = { left: 1, right: 3 };

function touchingContacts(hold: Hands) {
  return handContacts(hold).filter(contact => {
    const span = contact.hand === 'left' ? hold.leftSpan : hold.rightSpan;
    const padsOff = contact.part === 'fingers' && span === NO_GRIP_SPAN[contact.hand];
    return !padsOff;
  });
}

type BusyContacts = { hand: Hand; parts: readonly HandPart[] } | null;

function holdsCube(hold: Hands, busy: BusyContacts = null) {
  const gripping = touchingContacts(hold).filter(contact =>
    !(busy?.hand === contact.hand && busy.parts.includes(contact.part)));
  const thumbFaces = gripping.filter(contact => contact.part === 'thumb').map(contact => contact.face);
  const fingerFaces = gripping.filter(contact => contact.part === 'fingers').map(contact => contact.face);
  return thumbFaces.some(face => fingerFaces.includes(OPPOSITE_RING_FACE[face]) || thumbFaces.includes(OPPOSITE_RING_FACE[face]));
}

type Reach = { mover: LastMover; discomfort: number; busy: BusyContacts };

function reachingHands(hold: Hands, move: Move3x3, rules: ContactRules): Reach[] {
  const present = touchingContacts(hold);
  const isPresent = (need: ContactCondition) => present.some(contact =>
    contact.hand === need.hand && contact.part === need.part && need.faces.includes(contact.face));
  const isBlocked = (hand: Hand | null, part: HandPart | null) => (rules.blocks.get(move) ?? []).some(block => {
    const moverMatches = !block.mover || (
      (block.mover.hand === null || block.mover.hand === hand) && (block.mover.part === null || block.mover.part === part));
    return moverMatches && block.when.every(isPresent);
  });
  const required = rules.contacts.get(move);
  if (!required) {
    if (!rollableMoves.has(move)) return isBlocked(null, null) ? [] : [{ mover: 'none', discomfort: 0, busy: null }];
    const turningHand = RIGHT_HAND_LAYERS.has(cube3x3.layer(move)) ? 'right' : 'left';
    if (isBlocked(turningHand, null)) return [];
    return [{ mover: turningHand, discomfort: 0, busy: { hand: turningHand, parts: ['thumb', 'fingers'] } }];
  }
  return (['left', 'right'] as const).flatMap(hand => (['thumb', 'fingers'] as const).flatMap(part => {
    if (isBlocked(hand, part)) return [];
    const reachable = required.filter(need => need.part === part && (need.hand === null || need.hand === hand)
      && isPresent({ hand, part, faces: need.faces }) && need.when.every(isPresent));
    if (reachable.length === 0) return [];
    const thumbCannotGripWhileTurning: BusyContacts = part === 'thumb' ? { hand, parts: ['thumb'] } : null;
    return [{
      mover: `${hand}Fingers` as const,
      discomfort: Math.min(...reachable.map(need => need.discomfort)),
      busy: thumbCannotGripWhileTurning,
    }];
  }));
}

type Transition = {
  category: string | null;
  next: Hold;
  advancesMove: boolean;
  discomfort: number;
  penalties: PenaltyCounts;
  layerSwaps?: number;
};

type Frame = Readonly<Record<Move3x3, Move3x3>>;

const IDENTITY_FRAME = Object.fromEntries(MOVES_3X3.map(move => [move, move])) as Frame;
const frameKey = (frame: Frame) => `${frame.U} ${frame.F}`;

// a frame maps each written move to the move turned in the hands. ROTATE_3X3[r] gives r' m r, so the inverse rotation's table is used to get r m r'.
function absorbWrittenRotation(frame: Frame, rotation: Rotation3x3): Frame {
  const conjugate = ROTATE_3X3[INVERT_3X3[rotation] as Rotation3x3];
  return Object.fromEntries(MOVES_3X3.map(move => [move, frame[conjugate[move]]])) as Frame;
}

function owePhysicalRotation(frame: Frame, rotation: Rotation3x3): Frame {
  const conjugate = ROTATE_3X3[INVERT_3X3[rotation] as Rotation3x3];
  return Object.fromEntries(MOVES_3X3.map(move => [move, conjugate[frame[move]]])) as Frame;
}

function buildFrames() {
  const frames: Frame[] = [IDENTITY_FRAME];
  const indexByKey = new Map([[frameKey(IDENTITY_FRAME), 0]]);
  const indexOf = (frame: Frame) => {
    const key = frameKey(frame);
    if (!indexByKey.has(key)) {
      indexByKey.set(key, frames.length);
      frames.push(frame);
    }
    return indexByKey.get(key)!;
  };
  const afterWritten: Map<Rotation3x3, number>[] = [];
  const afterPhysical: Map<Rotation3x3, number>[] = [];
  for (let index = 0; index < frames.length; index++) {
    afterWritten[index] = new Map(ROTATIONS_3X3.map(rotation => [rotation, indexOf(absorbWrittenRotation(frames[index], rotation))]));
    afterPhysical[index] = new Map(ROTATIONS_3X3.map(rotation => [rotation, indexOf(owePhysicalRotation(frames[index], rotation))]));
  }
  const quarterRotations = ROTATIONS_3X3.filter(rotation => Math.abs(cube3x3.amount(rotation)) === 1);
  const distance: number[] = [0];
  const queue = [0];
  for (const index of queue) {
    for (const rotation of quarterRotations) {
      const neighbor = afterPhysical[index].get(rotation)!;
      if (distance[neighbor] !== undefined) continue;
      distance[neighbor] = distance[index] + 1;
      queue.push(neighbor);
    }
  }
  return { frames, afterWritten, afterPhysical, distance };
}

const FRAMES = buildFrames();
const FRAME_COUNT = FRAMES.frames.length;
const QUARTER_X_FRAMES: ReadonlySet<number> = new Set((['x', "x'"] as const).map(rotation => FRAMES.afterPhysical[0].get(rotation)!));

const OPPOSITE_TURN_LAYER: Readonly<Record<TurnLayer3x3, TurnLayer3x3>> = {
  R: 'l', L: 'r', U: 'd', D: 'u', F: 'b', B: 'f',
  r: 'L', l: 'R', u: 'D', d: 'U', f: 'B', b: 'F',
};

function buildLayerSwaps() {
  const swaps = new Map<Move3x3, { move: Move3x3; rotation: Rotation3x3 }>();
  for (const move of MOVES_3X3) {
    const layer = cube3x3.layer(move);
    if (!(layer in OPPOSITE_TURN_LAYER)) continue;
    const opposite = OPPOSITE_TURN_LAYER[layer as TurnLayer3x3];
    const { axis: rotationLayer, sign } = GEOMETRY_3X3[layer];
    // the partner turns its layers by -angle and the rotation turns every layer by angle. The move's own layers end up at angle and the partner's at 0, as in R = l x.
    const angle = sign * cube3x3.amount(move);
    swaps.set(move, {
      move: cube3x3.make(opposite, (-angle / GEOMETRY_3X3[opposite].sign) as Amount),
      rotation: cube3x3.make(rotationLayer, (angle / GEOMETRY_3X3[rotationLayer].sign) as Amount) as Rotation3x3,
    });
  }
  return swaps;
}

const LAYER_SWAPS = buildLayerSwaps();

const COST_EPSILON = 1e-9;
const THUMB_VALUES = 2 * handLimits.maxThumb + 1;
const SPAN_VALUES = handLimits.maxSpan - handLimits.minSpan + 1;
const HAND_STATES = THUMB_VALUES * SPAN_VALUES * THUMB_VALUES * SPAN_VALUES;
const HOLD_STATES = HAND_STATES * FRAME_COUNT * LAST_MOVERS.length * LAYER_HOLD_STATES * LAYER_HOLD_STATES;

const thumbRange = Array.from({ length: THUMB_VALUES }, (_, index) => index - handLimits.maxThumb);

function handsIndex(hands: Hands) {
  const left = (hands.leftThumb + handLimits.maxThumb) * SPAN_VALUES + hands.leftSpan - handLimits.minSpan;
  const right = (hands.rightThumb + handLimits.maxThumb) * SPAN_VALUES + hands.rightSpan - handLimits.minSpan;
  return left * THUMB_VALUES * SPAN_VALUES + right;
}

const HANDS: readonly Hands[] = Array.from({ length: HAND_STATES }, (_, index) => {
  const handValues = THUMB_VALUES * SPAN_VALUES;
  const left = Math.floor(index / handValues);
  const right = index % handValues;
  return {
    leftThumb: Math.floor(left / SPAN_VALUES) - handLimits.maxThumb,
    leftSpan: (left % SPAN_VALUES) + handLimits.minSpan,
    rightThumb: Math.floor(right / SPAN_VALUES) - handLimits.maxThumb,
    rightSpan: (right % SPAN_VALUES) + handLimits.minSpan,
  };
});

export function parseCsv(text: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let inQuotes = false;
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (inQuotes) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index += 2;
        continue;
      }
      if (char === '"') inQuotes = false;
      else field += char;
      index++;
      continue;
    }
    if (char === '"') inQuotes = true;
    else if (char === ',') {
      record.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index++;
      record.push(field);
      records.push(record);
      record = [];
      field = '';
    } else field += char;
    index++;
  }
  if (field !== '' || record.length > 0) {
    record.push(field);
    records.push(record);
  }
  return records;
}

function categoryKey(move: string, [left, right]: GripPair, roll: RollAmount = 0) {
  return `${move}${left}${right}${roll ? `r${roll}` : ''}`;
}

function expandMoveCell(cell: string, csvRow: number): Move3x3[] {
  return cell.split(',').map(cellPart => cellPart.trim()).filter(Boolean).flatMap(cellPart => {
    const texts = cellPart.endsWith('*')
      ? ['', "'", '2', "2'"].map(suffix => cellPart.slice(0, -1) + suffix)
      : [cellPart];
    return texts.map(text => {
      const move = cube3x3.parseMove(text);
      if (!move) throw new Error(`CSV row ${csvRow}: "${text}" is not a move`);
      return move;
    });
  });
}

function parseGrip(cell: string, csvRow: number): number {
  const grip = Number(cell);
  if (!Number.isInteger(grip) || Math.abs(grip) > handLimits.maxThumb) {
    throw new Error(`CSV row ${csvRow}: grip "${cell}" is not an integer within ±${handLimits.maxThumb}`);
  }
  return grip;
}

function parseDiscomfort(cell: string, csvRow: number): number | null {
  const trimmed = cell.trim();
  if (trimmed === '' || trimmed === 'N/A') return null;
  const discomfort = Number(trimmed);
  if (!Number.isFinite(discomfort) || discomfort < 0) {
    throw new Error(`CSV row ${csvRow}: discomfort "${cell}" is not a number ≥ 0`);
  }
  return discomfort;
}

function withRollVariants(base: Omit<FingertrickEntry, 'roll' | 'category'>): FingertrickEntry[] {
  const maxRoll = rollableMoves.has(base.move) ? Math.min(2, Math.abs(cube3x3.amount(base.move))) : 0;
  return Array.from({ length: maxRoll + 1 }, (_, roll) => ({
    ...base,
    roll: roll as RollAmount,
    category: categoryKey(base.move, base.start, roll as RollAmount),
  }));
}

export function loadFingertrickTable(csvText: string, contactsJsonText: string): FingertrickTable {
  const entries = new Map<Move3x3, FingertrickEntry[]>();
  const rotationDiscomfort = new Map<Rotation3x3, number | null>();
  const seenCategories = new Map<string, number>();

  const addEntry = (base: Omit<FingertrickEntry, 'roll' | 'category'>) => {
    const key = categoryKey(base.move, base.start);
    const earlierRow = seenCategories.get(key);
    if (earlierRow !== undefined) {
      throw new Error(`CSV row ${base.csvRow}: ${key} is already listed on row ${earlierRow}`);
    }
    seenCategories.set(key, base.csvRow);
    const list = entries.get(base.move) ?? [];
    list.push(...withRollVariants(base));
    entries.set(base.move, list);
  };

  const [, ...records] = parseCsv(csvText);
  const csvEntries: Omit<FingertrickEntry, 'roll' | 'category'>[] = [];
  let moves: Move3x3[] = [];
  records.forEach((record, recordIndex) => {
    const csvRow = recordIndex + 2;
    const [moveCell = '', leftCell = '', rightCell = '', discomfortCell = ''] = record;
    if (record.every(cell => cell.trim() === '')) return;
    if (moveCell.trim() !== '') moves = expandMoveCell(moveCell, csvRow);
    if (moves.length === 0) throw new Error(`CSV row ${csvRow}: no move listed on this row or above it`);

    const discomfort = parseDiscomfort(discomfortCell, csvRow);
    const gripsNotApplicable = leftCell.trim() === 'N/A' && rightCell.trim() === 'N/A';

    for (const move of moves) {
      if (cube3x3.isRotation(move)) {
        if (!gripsNotApplicable) throw new Error(`CSV row ${csvRow}: rotation ${move} must use N/A grips`);
        rotationDiscomfort.set(move, discomfort);
        continue;
      }
      if (gripsNotApplicable) continue;
      csvEntries.push({
        move,
        start: [parseGrip(leftCell, csvRow), parseGrip(rightCell, csvRow)],
        discomfort,
        csvRow,
      });
    }
  });

  csvEntries.forEach(addEntry);

  const rightHandEntries = csvEntries.filter(entry => RIGHT_HAND_LAYERS.has(cube3x3.layer(entry.move)));
  for (const entry of rightHandEntries) {
    addEntry({
      ...entry,
      move: MIRROR_3X3.M[entry.move],
      start: [-entry.start[1] || 0, -entry.start[0] || 0],
    });
  }

  const rules = loadContacts(contactsJsonText);
  const matrix: FingertrickMatrix = {
    moves: buildMoveRows(entries, rules),
    regrips: HANDS.map(buildRegripRow),
    rotations: buildRotationRows(rotationDiscomfort),
  };
  return { entries, ...rules, matrix };
}

function parseContact(value: unknown, where: string): RequiredContact {
  const { hand, part, faces, discomfort = 0, when = [] } = (value ?? {}) as Record<string, unknown>;
  const isHand = hand === undefined || hand === 'left' || hand === 'right';
  const isPart = part === 'thumb' || part === 'fingers';
  const areFaces = Array.isArray(faces) && faces.length > 0
    && faces.every(face => typeof face === 'string' && face in OPPOSITE_RING_FACE);
  const isDiscomfort = typeof discomfort === 'number' && Number.isFinite(discomfort) && discomfort >= 0;
  if (!isHand || !isPart || !areFaces || !isDiscomfort || !Array.isArray(when)) {
    throw new Error(`contacts JSON ${where}: ${JSON.stringify(value)} needs part "thumb" or "fingers", a non-empty faces array of F, U, B or D, an optional hand "left" or "right", an optional discomfort ≥ 0, and an optional "when" array`);
  }
  return {
    hand: (hand as Hand | undefined) ?? null,
    part,
    faces: faces as RingFace[],
    discomfort,
    when: parseConditions(when, where),
  };
}

function parseConditions(when: unknown[], where: string): ContactCondition[] {
  return when.map(value => {
    const { hand, part, faces } = parseContact(value, where);
    if (hand === null) throw new Error(`contacts JSON ${where}: every "when" contact needs a hand`);
    return { hand, part, faces };
  });
}

function parseMoveList(moves: unknown[], where: string): Move3x3[] {
  return moves.map(text => {
    const move = typeof text === 'string' ? cube3x3.parseMove(text) : null;
    if (!move) throw new Error(`contacts JSON ${where}: ${JSON.stringify(text)} is not a move`);
    return move;
  });
}

function parseBlock(group: Record<string, unknown>, where: string): Block {
  const { mover, when } = group;
  let parsedMover: Block['mover'] = null;
  if (mover !== undefined) {
    const { hand, part } = (mover ?? {}) as Record<string, unknown>;
    const isHand = hand === undefined || hand === 'left' || hand === 'right';
    const isPart = part === undefined || part === 'thumb' || part === 'fingers';
    if (!isHand || !isPart) {
      throw new Error(`contacts JSON ${where}: mover ${JSON.stringify(mover)} needs an optional hand "left" or "right" and an optional part "thumb" or "fingers"`);
    }
    parsedMover = { hand: (hand as Hand | undefined) ?? null, part: (part as HandPart | undefined) ?? null };
  }
  if (!Array.isArray(when) || when.length === 0) throw new Error(`contacts JSON ${where}: needs a non-empty "when" array`);
  return { mover: parsedMover, when: parseConditions(when, where) };
}

function loadContacts(contactsJsonText: string) {
  const contacts = new Map<Move3x3, RequiredContact[]>();
  const blocks = new Map<Move3x3, Block[]>();
  const groups: unknown = JSON.parse(contactsJsonText);
  if (!Array.isArray(groups)) throw new Error('contacts JSON must be an array of { moves, contacts } and { blocked, mover, when } groups');
  groups.forEach((group, groupIndex) => {
    const where = `group ${groupIndex + 1}`;
    const fields = (group ?? {}) as Record<string, unknown>;
    if (Array.isArray(fields.blocked)) {
      const block = parseBlock(fields, where);
      for (const move of parseMoveList(fields.blocked, where)) blocks.set(move, [...(blocks.get(move) ?? []), block]);
      return;
    }
    const { moves, contacts: options } = fields;
    if (!Array.isArray(moves) || !Array.isArray(options) || options.length === 0) {
      throw new Error(`contacts JSON ${where}: needs a "moves" array and a non-empty "contacts" array, or a "blocked" array`);
    }
    const required = options.map(option => parseContact(option, where));
    for (const move of parseMoveList(moves, where)) {
      if (contacts.has(move)) throw new Error(`contacts JSON ${where}: ${move} is already listed`);
      contacts.set(move, required);
    }
  });
  return { contacts, blocks };
}

function withinLimits(thumb: number, span: number) {
  return Math.abs(thumb) <= handLimits.maxThumb && span >= handLimits.minSpan && span <= handLimits.maxSpan;
}

function buildRegripRow(hands: Hands): MatrixRegrip[] {
  const row: MatrixRegrip[] = [];
  const handOptions = [
    { name: 'L', hand: 'left', thumb: hands.leftThumb, span: hands.leftSpan, otherHandSpan: hands.rightSpan },
    { name: 'R', hand: 'right', thumb: hands.rightThumb, span: hands.rightSpan, otherHandSpan: hands.leftSpan },
  ] as const;
  for (const hand of handOptions) {
    const otherHandGraspsCube = hand.otherHandSpan === handLimits.homeSpan;
    if (!otherHandGraspsCube) continue;
    for (const targetThumb of thumbRange) {
      for (let targetSpan: number = handLimits.minSpan; targetSpan <= handLimits.maxSpan; targetSpan++) {
        if (targetThumb === hand.thumb && targetSpan === hand.span) continue;
        const next: Hands = hand.name === 'L'
          ? { ...hands, leftThumb: targetThumb, leftSpan: targetSpan }
          : { ...hands, rightThumb: targetThumb, rightSpan: targetSpan };
        if (!holdsCube(next)) continue;
        const spanSuffix = targetSpan === handLimits.homeSpan ? '' : `s${targetSpan}`;
        const regripName = `regrip${hand.name}${hand.thumb}${targetThumb}${spanSuffix}`;
        const endsAtFarGrip = Math.abs(targetThumb) === handLimits.maxThumb;
        row.push({
          hand: hand.hand,
          softCategory: `s-${regripName}`,
          hardCategory: `h-${regripName}`,
          nextHands: handsIndex(next),
          weight: endsAtFarGrip ? 2 : 1,
        });
      }
    }
  }
  return row;
}

function buildRotationRows(rotationDiscomfort: ReadonlyMap<Rotation3x3, number | null>) {
  const physicalRotations = new Set(ROTATIONS_3X3.flatMap(rotation => executableMoves(rotation)));
  const homeThumbPairs = thumbRange.flatMap(leftThumb => thumbRange
    .filter(rightThumb => leftThumb === 0 || rightThumb === 0)
    .map(rightThumb => ({ leftThumb, leftSpan: handLimits.homeSpan, rightThumb, rightSpan: handLimits.homeSpan })));
  const endHands = homeThumbPairs.filter(hands => holdsCube(hands)).map(handsIndex);
  const rows = new Map<Move3x3, MatrixRotation[][]>();
  for (const physical of physicalRotations) {
    const discomfort = rotationDiscomfort.get(physical as Rotation3x3) ?? 0;
    rows.set(physical, HANDS.map(hands => {
      const someHandGraspsCube = hands.leftSpan === handLimits.homeSpan || hands.rightSpan === handLimits.homeSpan;
      if (!someHandGraspsCube) return [];
      const category = categoryKey(physical, [hands.leftThumb, hands.rightThumb]);
      return endHands.map(nextHands => ({ category, discomfort, nextHands }));
    }));
  }
  return rows;
}

function buildMoveRows(entries: ReadonlyMap<Move3x3, readonly FingertrickEntry[]>, rules: ContactRules) {
  const rows = new Map<Move3x3, MatrixMove[][]>();
  for (const [move, moveEntries] of entries) {
    rows.set(move, HANDS.map(hands => moveEntries.flatMap(entry => {
      if (entry.start[0] !== hands.leftThumb || entry.start[1] !== hands.rightThumb) return [];
      const next = endHands(hands, entry);
      if (!next || !holdsCube(next)) return [];
      return reachingHands(hands, move, rules)
        .filter(reach => holdsCube(hands, reach.busy))
        .map(reach => ({
          category: entry.category,
          nextHands: handsIndex(next),
          discomfort: (entry.discomfort ?? 0) + reach.discomfort,
          roll: entry.roll,
          mover: reach.mover,
        }));
    })));
  }
  return rows;
}

function regripTransitions(hold: Hold, table: FingertrickTable): Transition[] {
  return table.matrix.regrips[handsIndex(hold)].map(regrip => {
    const lastMoveNeededBothHands = hold.lastMover === 'both' || hold.lastMover === 'left' || hold.lastMover === 'right';
    const isHard = lastMoveNeededBothHands || hold.lastMover.startsWith(regrip.hand);
    return {
      category: isHard ? regrip.hardCategory : regrip.softCategory,
      next: {
        ...HANDS[regrip.nextHands],
        frame: hold.frame,
        lastMover: hold.lastMover,
        leftLayerHold: regrip.hand === 'left' ? 0 : hold.leftLayerHold,
        rightLayerHold: regrip.hand === 'right' ? 0 : hold.rightLayerHold,
      },
      advancesMove: false,
      discomfort: 0,
      penalties: { ...NO_PENALTIES, [isHard ? 'hardRegrip' : 'softRegrip']: regrip.weight },
    };
  });
}

function rotationTransitions(hold: Hold, written: Rotation3x3, table: FingertrickTable): Transition[] {
  const absorbed: Transition = {
    category: null,
    next: { ...hold, frame: FRAMES.afterWritten[hold.frame].get(written)! },
    advancesMove: true,
    discomfort: 0,
    penalties: NO_PENALTIES,
  };
  const relabeled = FRAMES.frames[hold.frame][written];
  const hands = handsIndex(hold);
  const performed = executableMoves(relabeled).flatMap(physical =>
    (table.matrix.rotations.get(physical)?.[hands] ?? []).map(rotation => ({
      category: rotation.category,
      next: { ...HANDS[rotation.nextHands], frame: hold.frame, lastMover: 'both' as const, leftLayerHold: 0, rightLayerHold: 0 },
      advancesMove: true,
      discomfort: rotation.discomfort,
      penalties: { ...NO_PENALTIES, rotation: 1 },
    })));
  return [absorbed, ...performed];
}

function endHands(hands: Hands, entry: FingertrickEntry): Hands | null {
  if (!rollableMoves.has(entry.move)) return hands;
  const quarterTurns = cube3x3.amount(entry.move);
  const direction = Math.sign(quarterTurns);
  const turnsRightHand = RIGHT_HAND_LAYERS.has(cube3x3.layer(entry.move));
  const thumb = (turnsRightHand ? hands.rightThumb : hands.leftThumb) + quarterTurns - direction * entry.roll;
  const span = (turnsRightHand ? hands.rightSpan : hands.leftSpan) + direction * entry.roll;
  if (!withinLimits(thumb, span)) return null;
  return turnsRightHand
    ? { ...hands, rightThumb: thumb, rightSpan: span }
    : { ...hands, leftThumb: thumb, leftSpan: span };
}

export function executableMoves(move: Move3x3): Move3x3[] {
  const writtenAsClockwiseDouble = cube3x3.amount(move) === 2;
  return writtenAsClockwiseDouble ? [move, cube3x3.make(cube3x3.layer(move), -2)] : [move];
}

function areConcurrent(first: Move3x3, second: Move3x3) {
  const [firstGeometry, secondGeometry] = [GEOMETRY_3X3[cube3x3.layer(first)], GEOMETRY_3X3[cube3x3.layer(second)]];
  const bothQuarterTurns = Math.abs(cube3x3.amount(first)) === 1 && Math.abs(cube3x3.amount(second)) === 1;
  const [firstLayers, secondLayers] = [firstGeometry.layers, secondGeometry.layers];
  const bothFaceLayers = firstLayers.length === 1 && secondLayers.length === 1 && firstLayers[0] !== 0 && secondLayers[0] !== 0;
  const onOppositeSides = bothFaceLayers && firstLayers[0] !== secondLayers[0];
  const sameTurnDirection = firstGeometry.sign * cube3x3.amount(first) === secondGeometry.sign * cube3x3.amount(second);
  return bothQuarterTurns && firstGeometry.axis === secondGeometry.axis && onOppositeSides && sameTurnDirection;
}

function nextPhysicalTurn(moves: readonly Move3x3[], moveIndex: number, frame: number): Move3x3 | null {
  let nextIndex = moveIndex + 1;
  let nextFrame = frame;
  while (nextIndex < moves.length && cube3x3.isRotation(moves[nextIndex])) {
    nextFrame = FRAMES.afterWritten[nextFrame].get(moves[nextIndex] as Rotation3x3)!;
    nextIndex++;
  }
  return nextIndex < moves.length ? FRAMES.frames[nextFrame][moves[nextIndex]] : null;
}

function moveTransitions(hold: Hold, moves: readonly Move3x3[], moveIndex: number, table: FingertrickTable, framePolicy: FramePolicy): Transition[] {
  const written = moves[moveIndex];
  if (cube3x3.isRotation(written)) return rotationTransitions(hold, written, table);
  const physical = FRAMES.frames[hold.frame][written];
  const relabeled = physical !== written;
  if (framePolicy === 'faithful' && relabeled && !QUARTER_X_FRAMES.has(hold.frame)) return [];
  const asWritten = executableMoves(physical).map(move => ({ move, frame: hold.frame, layerSwaps: 0 }));
  const swapped = asWritten.flatMap(option => {
    const swap = LAYER_SWAPS.get(option.move);
    if (!swap) return [];
    const frame = FRAMES.afterPhysical[hold.frame].get(swap.rotation)!;
    const movesAwayFromWrittenFrame = FRAMES.distance[frame] > FRAMES.distance[hold.frame];
    if (framePolicy === 'faithful' && movesAwayFromWrittenFrame && !QUARTER_X_FRAMES.has(frame)) return [];
    return [{ move: swap.move, frame, layerSwaps: 1 }];
  });
  const hands = handsIndex(hold);
  const transitions: Transition[] = [];
  const followsConcurrentMove = hold.lastMover.endsWith('ConcurrentNext');
  for (const option of [...asWritten, ...swapped]) {
    const nextTurn = nextPhysicalTurn(moves, moveIndex, option.frame);
    const concurrentWithNext = nextTurn !== null && areConcurrent(option.move, nextTurn);
    const concurrentWithLast = followsConcurrentMove && option.layerSwaps === 0;
    const layerUse = LAYER_USES.get(option.move);
    const gripShift = layerUse
      ? needsGripShift(hold.leftLayerHold, layerUse) || needsGripShift(hold.rightLayerHold, layerUse)
      : false;
    const leftLayerHold = layerUse ? holdLayersFor(hold.leftLayerHold, layerUse) : hold.leftLayerHold;
    const rightLayerHold = layerUse ? holdLayersFor(hold.rightLayerHold, layerUse) : hold.rightLayerHold;
    for (const matrixMove of table.matrix.moves.get(option.move)?.[hands] ?? []) {
      const sameFingersAsLastMove = matrixMove.mover.endsWith('Fingers') && hold.lastMover.startsWith(matrixMove.mover);
      const mover = (concurrentWithNext && CONCURRENT_NEXT_MOVER[matrixMove.mover]) || matrixMove.mover;
      transitions.push({
        category: matrixMove.category,
        next: { ...HANDS[matrixMove.nextHands], frame: option.frame, lastMover: mover, leftLayerHold, rightLayerHold },
        advancesMove: true,
        discomfort: matrixMove.discomfort,
        penalties: {
          ...NO_PENALTIES,
          // a grip shift is charged as a soft regrip. It has no weight of its own.
          softRegrip: gripShift ? 1 : 0,
          roll: matrixMove.roll,
          overwork: sameFingersAsLastMove && !concurrentWithLast ? 1 : 0,
        },
        layerSwaps: option.layerSwaps,
      });
    }
  }
  return transitions;
}

const TILTS = [
  { rotation: "x'", leftShift: -1, rightShift: 1 },
  { rotation: 'x', leftShift: 1, rightShift: -1 },
] as const;

function endOfAlgTransitions(hold: Hold): Transition[] {
  if (hold.frame === 0) {
    if (hold.leftThumb === 0 && hold.rightThumb === 0) return [];
    return [{
      category: null,
      next: { ...START_HOLD, lastMover: 'both' },
      advancesMove: false,
      discomfort: 0,
      penalties: { ...NO_PENALTIES, endRegrip: 1 },
    }];
  }
  const tilts = TILTS.flatMap(tilt => {
    const tilted = { ...hold, leftThumb: hold.leftThumb + tilt.leftShift, rightThumb: hold.rightThumb + tilt.rightShift };
    const reachesWrittenFrame = FRAMES.afterPhysical[hold.frame].get(tilt.rotation) === 0;
    const handsWithinLimits = withinLimits(tilted.leftThumb, tilted.leftSpan) && withinLimits(tilted.rightThumb, tilted.rightSpan);
    if (!reachesWrittenFrame || !handsWithinLimits || !holdsCube(tilted)) return [];
    return [{
      category: null,
      next: { ...tilted, frame: 0, lastMover: 'both' as const },
      advancesMove: false,
      discomfort: 0,
      penalties: NO_PENALTIES,
    }];
  });
  return [...tilts, {
    category: 'h-reframe',
    next: { ...hold, frame: 0, lastMover: 'both' },
    advancesMove: false,
    discomfort: 0,
    penalties: { ...NO_PENALTIES, endRegrip: FRAMES.distance[hold.frame] },
  }];
}

function isFinishedHold(hold: Hold, framePolicy: FramePolicy) {
  const atHomeInWrittenFrame = hold.frame === 0 && hold.leftThumb === 0 && hold.rightThumb === 0;
  return framePolicy === 'explore' || atHomeInWrittenFrame;
}

function transitionsFrom(hold: Hold, moveIndex: number, moves: readonly Move3x3[], table: FingertrickTable, framePolicy: FramePolicy) {
  if (moveIndex >= moves.length) return framePolicy === 'faithful' ? endOfAlgTransitions(hold) : [];
  return [...moveTransitions(hold, moves, moveIndex, table, framePolicy), ...regripTransitions(hold, table)];
}

const START_HOLD: Hold = {
  leftThumb: 0,
  leftSpan: handLimits.homeSpan,
  rightThumb: 0,
  rightSpan: handLimits.homeSpan,
  frame: 0,
  lastMover: 'none',
  leftLayerHold: 0,
  rightLayerHold: 0,
};

function holdIndex(hold: Hold) {
  const layerHolds = hold.rightLayerHold * LAYER_HOLD_STATES + hold.leftLayerHold;
  const moverAndLayerHolds = layerHolds * LAST_MOVERS.length + LAST_MOVERS.indexOf(hold.lastMover);
  return (moverAndLayerHolds * FRAME_COUNT + hold.frame) * HAND_STATES + handsIndex(hold);
}

type Priority = [number, number, number, number, number];

function comparePriority(a: Priority, b: Priority) {
  for (let index = 0; index < a.length; index++) {
    if (Math.abs(a[index] - b[index]) > COST_EPSILON) return a[index] - b[index];
  }
  return 0;
}

type CategoryTree = { depth: number; children: Map<string, CategoryTree>; isWholePath: boolean };

function buildCategoryTree(paths: readonly (readonly string[])[]) {
  const makeNode = (depth: number): CategoryTree => ({ depth, children: new Map(), isWholePath: false });
  const root = makeNode(0);
  for (const path of paths) {
    let node = root;
    for (const category of path) {
      if (!node.children.has(category)) node.children.set(category, makeNode(node.depth + 1));
      node = node.children.get(category)!;
    }
    node.isWholePath = true;
  }
  return root;
}

type TreeRule = 'avoid' | 'follow';

type Label = {
  key: number;
  hold: Hold;
  moveIndex: number;
  node: CategoryTree | null;
  priority: Priority;
  order: number;
  previous: { label: Label; transition: Transition } | null;
};

class MinHeap {
  private items: Label[] = [];

  get size() {
    return this.items.length;
  }

  private less(a: Label, b: Label) {
    const comparison = comparePriority(a.priority, b.priority);
    return comparison < 0 || (comparison === 0 && a.order < b.order);
  }

  push(item: Label) {
    const items = this.items;
    items.push(item);
    let index = items.length - 1;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (!this.less(items[index], items[parent])) break;
      [items[index], items[parent]] = [items[parent], items[index]];
      index = parent;
    }
  }

  pop(): Label | undefined {
    const items = this.items;
    const top = items[0];
    const last = items.pop();
    if (items.length === 0 || !last) return top;
    items[0] = last;
    let index = 0;
    while (true) {
      const left = 2 * index + 1;
      const right = left + 1;
      let smallest = index;
      if (left < items.length && this.less(items[left], items[smallest])) smallest = left;
      if (right < items.length && this.less(items[right], items[smallest])) smallest = right;
      if (smallest === index) break;
      [items[index], items[smallest]] = [items[smallest], items[index]];
      index = smallest;
    }
    return top;
  }
}

type PathLink = { from: Hold; transition: Transition };

function stepPriority(priority: Priority, from: Hold, transition: Transition, weights: PenaltyWeights): Priority {
  const stepPenaltyCost = penaltyCost(transition.penalties, weights);
  const gripSize = Math.abs(from.leftThumb) + Math.abs(from.rightThumb);
  const handOffHomeSpan = from.leftSpan !== handLimits.homeSpan || from.rightSpan !== handLimits.homeSpan;
  const stepOffHomeSpan = transition.category !== null && handOffHomeSpan ? 1 : 0;
  return [
    priority[0] + transition.discomfort + stepPenaltyCost,
    priority[1] + stepPenaltyCost,
    priority[2] + (transition.layerSwaps ?? 0),
    priority[3] + stepOffHomeSpan,
    priority[4] + gripSize,
  ];
}

function searchPaths(
  moves: readonly Move3x3[],
  table: FingertrickTable,
  framePolicy: FramePolicy,
  weights: PenaltyWeights,
  tree: CategoryTree,
  treeRule: TreeRule,
) {
  const labelsByNode = new Map<CategoryTree | null, Map<number, Label>>();
  const settled: Label[] = [];
  const heap = new MinHeap();
  let order = 0;

  const offer = (hold: Hold, moveIndex: number, node: CategoryTree | null, priority: Priority, previous: Label['previous']) => {
    const key = moveIndex * HOLD_STATES + holdIndex(hold);
    let labels = labelsByNode.get(node);
    if (!labels) {
      labels = new Map();
      labelsByNode.set(node, labels);
    }
    const known = labels.get(key);
    if (known && comparePriority(priority, known.priority) >= 0) return;
    const label: Label = { key, hold, moveIndex, node, priority, order: order++, previous };
    labels.set(key, label);
    heap.push(label);
  };

  // null means the path has left the avoided tree and is unrestricted. Undefined means the transition is not allowed.
  const nodeAfter = (node: CategoryTree | null, category: string | null) => {
    if (category === null || node === null) return node;
    const offTreeOrBlocked = treeRule === 'avoid' ? null : undefined;
    return node.children.get(category) ?? offTreeOrBlocked;
  };

  const endsAllowedPath = (node: CategoryTree | null) => treeRule === 'follow'
    ? node!.isWholePath
    : node === null || !node.isWholePath;

  offer(START_HOLD, 0, tree, [0, 0, 0, 0, 0], null);
  while (heap.size > 0) {
    const label = heap.pop()!;
    const replacedByCheaperLabel = labelsByNode.get(label.node)!.get(label.key) !== label;
    if (replacedByCheaperLabel) continue;
    settled.push(label);
    const isFinished = label.moveIndex === moves.length && isFinishedHold(label.hold, framePolicy) && endsAllowedPath(label.node);
    if (isFinished) return { finish: label, settled };
    for (const transition of transitionsFrom(label.hold, label.moveIndex, moves, table, framePolicy)) {
      const node = nodeAfter(label.node, transition.category);
      const leavesFollowedPath = node === undefined;
      if (leavesFollowedPath) continue;
      const moveIndex = label.moveIndex + (transition.advancesMove ? 1 : 0);
      const priority = stepPriority(label.priority, label.hold, transition, weights);
      offer(transition.next, moveIndex, node, priority, { label, transition });
    }
  }
  return { finish: null, settled };
}

function pathLinksTo(label: Label): PathLink[] {
  const links: PathLink[] = [];
  for (let current = label; current.previous; current = current.previous.label) {
    links.push({ from: current.previous.label.hold, transition: current.previous.transition });
  }
  return links.reverse();
}

function buildPath(transitions: PathLink[], moves: readonly Move3x3[], weights: PenaltyWeights): FingertrickPath {
  const counts: Record<string, number> = {};
  const steps: FingertrickStep[] = [];
  const penalties = { ...NO_PENALTIES };
  let discomfort = 0;
  let moveIndex = 0;
  for (const { from, transition } of transitions) {
    const written = transition.advancesMove ? moves[moveIndex] : null;
    if (transition.advancesMove) moveIndex++;
    discomfort += transition.discomfort;
    for (const feature of PENALTY_FEATURES) penalties[feature] += transition.penalties[feature];
    if (transition.category === null) continue;
    counts[transition.category] = (counts[transition.category] ?? 0) + 1;
    steps.push({
      category: transition.category,
      grip: [from.leftThumb, from.rightThumb],
      span: [from.leftSpan, from.rightSpan],
      written,
      discomfort: transition.discomfort,
      penalties: transition.penalties,
      cost: transition.discomfort + penaltyCost(transition.penalties, weights),
    });
  }
  const cost = discomfort + penaltyCost(penalties, weights);
  return { counts, steps, discomfort, penalties, cost };
}

function unreachableMove(moves: readonly Move3x3[], moveIndex: number): FingertrickFailure {
  return {
    error: `No path reaches past move ${moveIndex + 1} (${moves[moveIndex]}). The CSV has no usable entry for it from any reachable grip.`,
    moveIndex,
    move: moves[moveIndex] ?? null,
  };
}

export function approximateFingertricks(
  moves: readonly Move3x3[],
  table: FingertrickTable,
  framePolicy: FramePolicy = 'faithful',
  weights: PenaltyWeights = penaltyWeights,
): FingertrickPath | FingertrickFailure {
  const { finish, settled } = searchPaths(moves, table, framePolicy, weights, buildCategoryTree([]), 'avoid');
  if (!finish) return unreachableMove(moves, settled.reduce((furthest, label) => Math.max(furthest, label.moveIndex), 0));
  return buildPath(pathLinksTo(finish), moves, weights);
}

function cheapestOtherPath(
  moves: readonly Move3x3[],
  excludedPaths: readonly (readonly string[])[],
  table: FingertrickTable,
  framePolicy: FramePolicy,
  weights: PenaltyWeights,
): FingertrickPath | null {
  const { finish } = searchPaths(moves, table, framePolicy, weights, buildCategoryTree(excludedPaths), 'avoid');
  return finish && buildPath(pathLinksTo(finish), moves, weights);
}

const MAX_EQUIVALENT_PATHS = 50;

export function nearestDistinctRival(
  moves: readonly Move3x3[],
  owner: FingertrickPath,
  table: FingertrickTable,
  framePolicy: FramePolicy = 'faithful',
  weights: PenaltyWeights = penaltyWeights,
) {
  const categoriesOf = (path: FingertrickPath) => path.steps.map(step => step.category);
  const isEquivalent = (path: FingertrickPath) => Math.abs(path.discomfort - owner.discomfort) <= COST_EPSILON
    && PENALTY_FEATURES.every(feature => path.penalties[feature] === owner.penalties[feature]);
  const equivalents: FingertrickPath[] = [];
  while (equivalents.length < MAX_EQUIVALENT_PATHS) {
    const rival = cheapestOtherPath(moves, [categoriesOf(owner), ...equivalents.map(categoriesOf)], table, framePolicy, weights);
    if (!rival || !isEquivalent(rival)) return { rival, equivalents };
    equivalents.push(rival);
  }
  return { rival: null, equivalents };
}

export function evaluatePath(
  moves: readonly Move3x3[],
  categories: readonly string[],
  table: FingertrickTable,
  framePolicy: FramePolicy = 'faithful',
  weights: PenaltyWeights = penaltyWeights,
): FingertrickPath | { error: string } {
  const { finish, settled } = searchPaths(moves, table, framePolicy, weights, buildCategoryTree([categories]), 'follow');
  if (finish) return buildPath(pathLinksTo(finish), moves, weights);
  const stepsMatched = settled.reduce((deepest, label) => Math.max(deepest, label.node!.depth), 0);
  const furthestLabels = settled.filter(label => label.node!.depth === stepsMatched);
  if (stepsMatched < categories.length) {
    const nextMoves = [...new Set(furthestLabels.map(label => moves[label.moveIndex] ?? 'nothing (all moves done)'))];
    return { error: `step ${stepsMatched + 1} "${categories[stepsMatched]}" is not possible here (next move: ${nextMoves.join(' or ')})` };
  }
  const furthestMove = furthestLabels.reduce((furthest, label) => Math.max(furthest, label.moveIndex), 0);
  return { error: `the path ends after ${furthestMove} of ${moves.length} moves` };
}
