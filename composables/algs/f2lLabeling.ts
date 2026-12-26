import { cube3x3, type Layer3x3, type Move3x3 } from '../../utils/parser/cube3x3';
import type { CubeState as SimpleCubeState, Color } from '../recon/SimpleCube';
import {
  analyzeF2lPair,
  applyMove,
  crossSolved,
  flattenState,
  pairEdgeOriented,
  type Facelets,
  type F2lPairInfo,
} from '../recon/f2lIntuitiveDetection';

export interface F2lSegment {
  label?: string;
  moves: Move3x3[];
  // index of the alg's own move each displayed move came from, since a turn may be split
  rawIndices?: number[];
}

export type F2lGroupName = 'Keyhole' | 'Commutator' | 'Conjugate';

// a named row is a group drawn with a border; an unnamed one holds a single loose segment
export interface F2lBreakdownRow {
  name?: F2lGroupName;
  segments: F2lSegment[];
}

// group membership rides along on segments through the pipeline, then folds into rows at the end
interface TaggedSegment extends F2lSegment {
  groupId?: number;
  groupName?: F2lGroupName;
}

function groupRows(tagged: TaggedSegment[]): F2lBreakdownRow[] {
  const rows: F2lBreakdownRow[] = [];
  let openId: number | null = null;

  for (const { groupId, groupName, ...segment } of tagged) {
    if (groupId === undefined || !groupName) {
      openId = null;
      rows.push({ segments: [segment] });
      continue;
    }
    if (openId !== groupId) {
      openId = groupId;
      rows.push({ name: groupName, segments: [] });
    }
    rows[rows.length - 1].segments.push(segment);
  }

  return rows;
}

const SPLITTABLE = new Set<Layer3x3>(['R', 'r', 'L', 'l']);

const isU = (move: Move3x3): boolean => cube3x3.layer(move) === 'U';
const isD = (move: Move3x3): boolean => cube3x3.layer(move) === 'D';
const allU = (moves: Move3x3[]): boolean => moves.every(isU);
const allD = (moves: Move3x3[]): boolean => moves.every(isD);
const cancels = (a: Move3x3, b: Move3x3): boolean =>
  cube3x3.layer(a) === cube3x3.layer(b) && (cube3x3.turns(a) + cube3x3.turns(b)) % 4 === 0;

const EO_ROTATION_LABEL = 'Rotate based on EO';
const PLAIN_ROTATION_LABEL = 'Rotate';

export const UNINFORMATIVE_LABELS: ReadonlySet<string> = new Set([EO_ROTATION_LABEL, PLAIN_ROTATION_LABEL]);

const FREE_PAIR_LABEL = 'Free the pair';
const MAKE_PAIR_LABEL = 'Make pair';
const SPLIT_PAIR_LABEL = 'Make split pair';

export const INSERT_PAIR_LABEL = 'Insert pair';
export const PAIRED_LABELS: ReadonlySet<string> = new Set([FREE_PAIR_LABEL, MAKE_PAIR_LABEL, SPLIT_PAIR_LABEL]);

// a rotation is based on EO only when it turns the pair edge from bad into good
const rotationLabel = (
  before?: Facelets | null,
  after?: Facelets | null,
  pairColors?: [Color, Color] | null,
): string => {
  if (!before || !after || !pairColors) return PLAIN_ROTATION_LABEL;
  const wasBad = pairEdgeOriented(before, pairColors) === false;
  const isGood = pairEdgeOriented(after, pairColors) === true;
  return wasBad && isGood ? EO_ROTATION_LABEL : PLAIN_ROTATION_LABEL;
};

function bodyStates(tokens: Move3x3[], start?: Facelets | null): (Facelets | null)[] {
  const states: (Facelets | null)[] = tokens.map(() => null);
  if (!start) return states;

  let state = start;
  for (let i = 0; i < tokens.length; i++) {
    states[i] = state;
    state = applyMove(state, tokens[i]);
  }
  return states;
}

const UDLabel = (moves: Move3x3[]): string | undefined => {
  if (allU(moves)) return 'AUF';
  if (allD(moves)) return 'Move D layer';
  return undefined;
};

// identify portions that aren't using labelStandard()
function labelSlice(
  moves: Move3x3[],
  state: Facelets | null,
  pairColors?: [Color, Color] | null,
): TaggedSegment[] {
  if (state && pairColors) {
    const labeled = labelStandard(moves, state, pairColors);
    if (labeled) return labeled;
  }
  return [{ label: UDLabel(moves), moves }];
}

// spans tile the run; the ones a detector left unlabeled are filled in here
function expandSpans(
  states: (Facelets | null)[],
  spans: TaggedSegment[],
  pairColors?: [Color, Color] | null,
): TaggedSegment[] {
  const segments: TaggedSegment[] = [];

  let offset = 0;
  for (const span of spans) {
    if (span.label) segments.push(span);
    else {
      const filled = labelSlice(span.moves, states[offset], pairColors);
      const { groupId, groupName } = span;
      segments.push(
        ...(groupId === undefined ? filled : filled.map((segment) => ({ ...segment, groupId, groupName }))),
      );
    }
    offset += span.moves.length;
  }

  return segments;
}

function isKeyholeWindow(window: Move3x3[]): boolean {
  const [open, first, middle, last, restore] = window;
  if (!isD(open) || !isD(restore) || !cancels(open, restore)) return false;
  const side = cube3x3.layer(first);
  if (side !== 'R' && side !== 'L') return false;
  return isU(middle) && cancels(first, last);
}

// keyhole only makes sense once the cross is done, so a window that opens before then is not one
function findKeyholeWindows(tokens: Move3x3[], states: (Facelets | null)[]): number[] {
  const starts: number[] = [];
  let i = 0;
  while (i + 5 <= tokens.length) {
    const state = states[i];
    if ((!state || crossSolved(state)) && isKeyholeWindow(tokens.slice(i, i + 5))) {
      starts.push(i);
      i += 5;
    } else {
      i++;
    }
  }
  return starts;
}

function labelKeyhole(
  body: Move3x3[],
  start?: Facelets | null,
  pairColors?: [Color, Color] | null,
): TaggedSegment[] | null {
  const states = bodyStates(body, start);
  const windows = findKeyholeWindows(body, states);
  if (!windows.length) return null;

  const spans: TaggedSegment[] = [];
  let cursor = 0;
  for (const [groupId, windowStart] of windows.entries()) {
    if (windowStart > cursor) spans.push({ moves: body.slice(cursor, windowStart) });

    const [open, first, middle, last, restore] = body.slice(windowStart, windowStart + 5);
    const tag = { groupId, groupName: 'Keyhole' as const };
    spans.push({ ...tag, label: 'Move D layer', moves: [open] });
    spans.push({ ...tag, label: 'Insert piece', moves: [first, middle, last] });
    spans.push({ ...tag, label: 'Undo D move', moves: [restore] });
    cursor = windowStart + 5;
  }

  if (cursor < body.length) spans.push({ moves: body.slice(cursor) });

  return expandSpans(states, spans, pairColors);
}

const RUD = new Set<Layer3x3>(['R', 'U', 'D']);
const LUD = new Set<Layer3x3>(['L', 'U', 'D']);

const isInverseOf = (a: Move3x3[], b: Move3x3[]): boolean =>
  a.length === b.length && a.every((token, i) => cancels(token, b[b.length - 1 - i]));

interface CandidateGroup {
  start: number;
  size: number;
  partner: number;
}

// a span of just (y)RU or (y)LU can be explained in other ways, so only RUD or LUD spans qualify
const spanQualifies = (span: Move3x3[]): boolean => {
  if (!span.some((token) => isD(token))) return false;
  const fits = (allowed: Set<Layer3x3>) => span.every((token) => allowed.has(cube3x3.layer(token)));
  return fits(RUD) || fits(LUD);
};

// create a process that uses a sliding window and checks for at least 3 moves where the normal and
// inverse are both present, for example, R D R' and R D' R'. We'll call these candidate groups.
function findCandidateGroups(tokens: Move3x3[], aufEnd: number): CandidateGroup[] {
  const groups: CandidateGroup[] = [];
  // increase window size until size is greater or equal to total number of moves divided by 2
  const maxSize = Math.max(3, Math.ceil(tokens.length / 2));

  for (let size = 3; size <= maxSize; size++) {
    for (let start = Math.max(0, aufEnd); start + size <= tokens.length; start++) {
      const window = tokens.slice(start, start + size);
      for (let partner = start + size + 1; partner + size <= tokens.length; partner++) {
        const end = partner + size;
        // return list of all sequences that have normal and inverse
        if (!isInverseOf(window, tokens.slice(partner, end))) continue;
        if (spanQualifies(tokens.slice(start, end))) groups.push({ start, size, partner });
      }
    }
  }

  return groups;
}

// check all combinations of candidate groups
function selectCandidateGroups(groups: CandidateGroup[]): CandidateGroup[] {
  const ordered = [...groups].sort((a, b) => a.start - b.start);
  let best: CandidateGroup[] = [];
  let bestCovered = 0;

  const search = (index: number, chosen: CandidateGroup[], covered: number, reach: number) => {
    // return the largest list of candidate groups that don't interfere. For a tie breaker, use the
    // candidate groups that capture the largest number of moves total
    if (chosen.length > best.length || (chosen.length === best.length && covered > bestCovered)) {
      best = [...chosen];
      bestCovered = covered;
    }
    for (let i = index; i < ordered.length; i++) {
      const group = ordered[i];
      if (group.start < reach) continue;
      const end = group.partner + group.size;
      chosen.push(group);
      search(i + 1, chosen, covered + end - group.start, end);
      chosen.pop();
    }
  };

  search(0, [], 0, 0);
  return best;
}

const restoreLabel = (moves: Move3x3[]): string => {
  if (allU(moves)) return 'Undo AUF';
  if (allD(moves)) return 'Undo D move';
  return 'Undo interchange';
};

function labelCommutatorOrConjugate(
  body: Move3x3[],
  aufEnd: number,
  start?: Facelets | null,
  pairColors?: [Color, Color] | null,
): TaggedSegment[] | null {
  // identify portion that is commutator or conjugate
  const selected = selectCandidateGroups(findCandidateGroups(body, aufEnd));
  if (!selected.length) return null;

  const spans: TaggedSegment[] = [];
  let cursor = 0;
  for (let index = 0; index < selected.length; index++) {
    const group = selected[index];
    if (group.start > cursor) spans.push({ moves: body.slice(cursor, group.start) });

    // any moves that are in between candidate groups is the B in a conjugate of form A B A'
    const setupEnd = group.start + group.size;
    const inner = body.slice(setupEnd, group.partner);
    const restoreEnd = group.partner + group.size;

    const nextStart = selected[index + 1]?.start ?? body.length;
    const tail = body.slice(restoreEnd, restoreEnd + inner.length);
    const isCommutator = restoreEnd + inner.length <= nextStart && isInverseOf(inner, tail);

    // create label for all identified conjugate and commutator parts
    const tag = { groupId: index, groupName: (isCommutator ? 'Commutator' : 'Conjugate') as F2lGroupName };
    spans.push({ ...tag, label: 'Set up', moves: body.slice(group.start, setupEnd) });
    spans.push({ ...tag, moves: inner });
    spans.push({ ...tag, label: 'Undo setup', moves: body.slice(group.partner, restoreEnd) });
    cursor = restoreEnd;

    if (isCommutator) {
      spans.push({ ...tag, label: restoreLabel(tail), moves: tail });
      cursor = restoreEnd + tail.length;
    }
  }

  if (cursor < body.length) spans.push({ moves: body.slice(cursor) });

  // join labels and return
  return expandSpans(bodyStates(body, start), spans, pairColors);
}

// a double or triple outer-slice turn can pass through cross-solved on its way, so the paths
// it could have been turned along are tried before treating it as one atomic move
function quarterPaths(token: Move3x3): Move3x3[][] {
  const layer = cube3x3.layer(token);
  if (!SPLITTABLE.has(layer)) return [];
  const amount = cube3x3.amount(token);
  const magnitude = Math.abs(amount);
  if (magnitude === 2) {
    const forward = cube3x3.make(layer, 1);
    const backward = cube3x3.make(layer, -1);
    return [[forward, forward], [backward, backward]];
  }
  if (magnitude === 3) {
    const quarter = cube3x3.make(layer, amount > 0 ? 1 : -1);
    return [[quarter, quarter, quarter]];
  }
  return [];
}

function mapExpandedToRaw(raw: Move3x3[], expanded: Move3x3[]): number[] {
  const map: number[] = [];
  let e = 0;
  for (let r = 0; r < raw.length && e < expanded.length; r++) {
    if (expanded[e] === raw[r]) {
      map[e++] = r;
      continue;
    }
    const target = cube3x3.turns(raw[r]);
    let amount = 0;
    while (e < expanded.length && cube3x3.layer(expanded[e]) === cube3x3.layer(raw[r])) {
      amount = (amount + cube3x3.turns(expanded[e])) % 4;
      map[e++] = r;
      if (amount === target) break;
    }
  }
  while (map.length < expanded.length) map.push(-1);
  return map;
}

function withRawIndices(segments: TaggedSegment[], raw: Move3x3[]): TaggedSegment[] {
  const map = mapExpandedToRaw(raw, segments.flatMap((segment) => segment.moves));
  let offset = 0;
  return segments.map((segment) => {
    const rawIndices = map.slice(offset, offset + segment.moves.length);
    offset += segment.moves.length;
    return { ...segment, rawIndices };
  });
}

interface Breakpoint {
  moves: Move3x3[];
  state: Facelets;
}

function expandTurns(start: Facelets, tokens: Move3x3[]): Move3x3[] {
  const expanded: Move3x3[] = [];
  let state = start;
  let wasSolved = crossSolved(state);

  for (const token of tokens) {
    let atoms = [token];
    for (const path of quarterPaths(token)) {
      let probe = state;
      let probeSolved = wasSolved;
      let passes = false;
      for (let i = 0; i < path.length - 1; i++) {
        probe = applyMove(probe, path[i]);
        const solved = crossSolved(probe);
        if (solved && !probeSolved) {
          passes = true;
          break;
        }
        probeSolved = solved;
      }
      if (passes) {
        atoms = path;
        break;
      }
    }

    for (const atom of atoms) {
      expanded.push(atom);
      state = applyMove(state, atom);
      wasSolved = crossSolved(state);
    }
  }

  return expanded;
}

function splitAtCrossSolved(start: Facelets, tokens: Move3x3[]): Breakpoint[] {
  const groups: Breakpoint[] = [];
  let state = start;
  let wasSolved = crossSolved(state);
  let current: Move3x3[] = [];

  for (const token of tokens) {
    current.push(token);
    state = applyMove(state, token);
    const solved = crossSolved(state);
    if (solved && !wasSolved) {
      groups.push({ moves: current, state });
      current = [];
    }
    wasSolved = solved;
  }

  if (current.length) groups.push({ moves: current, state });
  return groups;
}

const LONG_INSERTS = new Set<string>([
  "R' F R F'",
  "F R' F' R",
  "L F' L' F",
  "F' L F L'",
  "r U R' U' M",
  "M' U R U' r'",
  "R f' U' f",
  "L' f U f'",
  "R B U' B' R'",
  "L' B' U B L",  
]);

const isValidInsert = (moves: Move3x3[]): boolean => {
  let auf = 0;
  while (auf < moves.length && isU(moves[auf])) auf++;
  const insert = moves.slice(auf);
  return insert.length === 3 || LONG_INSERTS.has(cube3x3.format(insert));
};

function transitionLabel(before: F2lPairInfo, after: F2lPairInfo, moves: Move3x3[]): string | undefined {
  if (allU(moves)) return 'AUF';
  if (after.pairSolved && !before.pairSolved) {
    return isValidInsert(moves) ? INSERT_PAIR_LABEL : undefined;
  }

  const freedCorner = before.cornerInBottom && !after.cornerInBottom;
  const freedEdge = before.edgeInMiddle && after.edgeInTop;
  const freedBoth = freedCorner && freedEdge;

  const wasPaired = before.touching && before.minMoves >= 0 && before.minMoves <= 3;
  const isPaired = after.touching && after.minMoves >= 0 && after.minMoves <= 4;
  if (isPaired && !wasPaired) return freedBoth ? FREE_PAIR_LABEL : MAKE_PAIR_LABEL;

  const isSplitPair = !after.touching && after.minMoves >= 0 && after.minMoves <= 4;
  if (isSplitPair && (before.minMoves < 0 || before.minMoves > 4)) return SPLIT_PAIR_LABEL;

  if (before.minMoves >= 0 && after.minMoves >= 0 && after.minMoves < before.minMoves) return 'Set up pair';

  if (freedBoth) return 'Free both pieces';
  if (freedCorner) return 'Free the corner';
  if (freedEdge) return 'Free the edge';

  if (after.pairsSolved > before.pairsSolved) return 'Solve other pair';

  if (before.cornerInBottom !== after.cornerInBottom) {
    return after.cornerSolved ? 'Solve the corner' : 'Hide the corner';
  }
  if (before.edgeInMiddle !== after.edgeInMiddle) {
    return after.edgeSolved ? 'Solve the edge' : 'Hide the edge';
  }
  return undefined;
}

function labelStandard(body: Move3x3[], start: Facelets, pairColors: [Color, Color]): F2lSegment[] | null {
  const segments: F2lSegment[] = [];
  const groups = splitAtCrossSolved(start, body);

  let before = analyzeF2lPair(start, pairColors);
  if (!before) return null;

  for (const group of groups) {
    const after = analyzeF2lPair(group.state, pairColors);
    if (!after) return null;
    segments.push({ label: transitionLabel(before, after, group.moves), moves: group.moves });
    before = after;
  }

  return segments.some((segment) => segment.label) ? segments : null;
}

interface Run {
  moves: Move3x3[];
  rotation: boolean;
  start: Facelets | null;
  end: Facelets | null;
}

// rotations stand on their own, so the alg is cut into alternating rotation and move runs and
// each run is read in the single frame it lives in
function splitAtRotations(tokens: Move3x3[], start: Facelets | null): Run[] {
  const runs: Run[] = [];
  let state = start;
  let index = 0;

  while (index < tokens.length) {
    const rotation = cube3x3.isRotation(tokens[index]);
    const from = index;
    while (index < tokens.length && cube3x3.isRotation(tokens[index]) === rotation) index++;

    const moves = tokens.slice(from, index);
    let end = state;
    if (end) for (const token of moves) end = applyMove(end, token);
    runs.push({ moves, rotation, start: state, end });
    state = end;
  }

  return runs;
}

function labelRun(run: Run, aufEnd: number, pairColors?: [Color, Color] | null): TaggedSegment[] {
  if (run.rotation) return [{ label: rotationLabel(run.start, run.end, pairColors), moves: run.moves }];

  const keyhole = labelKeyhole(run.moves, run.start, pairColors);
  if (keyhole) return keyhole;

  const commutator = labelCommutatorOrConjugate(run.moves, aufEnd, run.start, pairColors);
  if (commutator) return commutator;

  return labelSlice(run.moves, run.start, pairColors);
}

/**
 * Breaks an F2L solution into rows in display (forward) order, where a row is either a
 * standalone labeled segment or a named group of them.
 * Returns null when nothing could be labeled, so the card can skip the dropdown.
 */
export function labelF2lAlg(
  raw: Move3x3[],
  caseState?: SimpleCubeState | null,
  pairColors?: [Color, Color] | null,
): F2lBreakdownRow[] | null {
  if (raw.length === 0) return null;

  const start = caseState ? flattenState(caseState) : null;
  const tokens = start ? expandTurns(start, raw) : raw;

  const segments: TaggedSegment[] = [];
  let groupOffset = 0;
  let runStart = 0;
  let leadingAuf = 0;
  while (leadingAuf < tokens.length && isU(tokens[leadingAuf])) leadingAuf++;

  for (const run of splitAtRotations(tokens, start)) {
    let maxId = -1;
    for (const segment of labelRun(run, leadingAuf - runStart, pairColors)) {
      if (segment.groupId === undefined) {
        segments.push(segment);
        continue;
      }
      maxId = Math.max(maxId, segment.groupId);
      segments.push({ ...segment, groupId: segment.groupId + groupOffset });
    }
    groupOffset += maxId + 1;
    runStart += run.moves.length;
  }

  if (!segments.some((segment) => segment.label)) return null;
  return groupRows(withRawIndices(segments, raw));
}
