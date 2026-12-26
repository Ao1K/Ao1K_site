import f2lPairChoiceWeights from '../../utils/f2lPairChoiceWeights.json';
import { cube3x3, type Move3x3, type Rotation3x3 } from '../../utils/parser/cube3x3';
import { CORNER_PIECE_DIRECTIONS, CORNER_POSITIONS, EDGE_PIECE_DIRECTIONS, EDGE_POSITIONS, effectiveToActualColor, getF2LPairStatus, readHashStateFromFacelets, SOLVED_HASH } from './cubeHashState';
import { buildF2LPairQueries, type F2LScoreIndex } from './f2lPairLookup';
import { estimateF2LSeconds } from './F2LSpeedEstimator';
import { applyMoves, faceletIndex, faceOfSticker, getMoveStickerMap, type Facelets } from './faceletCube';

export const POSITION_FEATURES = [
  'cornerStickersVisible',
  'edgeStickersVisible',
  'cornerAtTopFront',
  'cornerInOwnSlot',
  'cornerInOtherSlot',
  'edgeInOwnSlot',
  'edgeInOtherSlot',
  'edgeIsBad',
  'piecesTakenOut',
  'piecesPutIn',
  'badF2LEdgeChange',
  'endsFrontRight',
  'endsFrontLeft',
  'endsBackRight',
  'frontRightOpenAfter',
  'frontLeftOpenAfter',
  'backRightOpenAfter',
  'leavesDiagonalSlots',
] as const;

export const PREVIOUS_STEP_FEATURES = ['averageVisibleDuringPreviousStep', 'inTopLayerBeforePreviousStep'] as const;

export const ALG_FEATURES = ['seconds', 'rotations', 'isShort'] as const;

export const PAIR_CHOICE_FEATURES = [...ALG_FEATURES, ...POSITION_FEATURES, ...PREVIOUS_STEP_FEATURES] as const;

export type PositionFeatureValues = Record<(typeof POSITION_FEATURES)[number], number>;

export type PreviousStepFeatureValues = Record<(typeof PREVIOUS_STEP_FEATURES)[number], number>;

export type AlgFeatureValues = Record<(typeof ALG_FEATURES)[number], number>;

export type PairChoiceFeatureValues = AlgFeatureValues & PositionFeatureValues & PreviousStepFeatureValues;

export type PairChoiceWeights = PairChoiceFeatureValues;

export type PairOption = {
  pairColors: [string, string];
  moves: Move3x3[];
  position: PositionFeatureValues;
};

export type RankedPair = PairOption & {
  alg: AlgFeatureValues;
  previousStep: PreviousStepFeatureValues;
  probability: number;
};

type PairPlacement = {
  pairColors: [string, string];
  isSolved: boolean;
  corner: string;
  cornerSlot: string | null;
  edge: string;
  edgeSlot: string | null;
  ownSlot: string;
  isEdgeBad: boolean;
};

const EFFECTIVE_DOWN_COLOR = 'yellow';
export const SHORT_ALG_TURNS = 4;
const FREE_PAIR_TURNS = 3;
const VISIBLE_FACES = 'UFLR';
const FACE_NAMES = 'UDFRBL';
// when solutions score the same, the earliest rotation here wins. y2 is last so that y and y' are preferred.
const Y_ROTATIONS: readonly (Rotation3x3 | null)[] = [null, 'y', "y'", 'y2'];
const CORNER_LOCATIONS = Object.keys(CORNER_PIECE_DIRECTIONS);
const EDGE_LOCATIONS = Object.keys(EDGE_PIECE_DIRECTIONS).slice(0, 12);
const ORIENTATIONS_PER_CORNER = 3;
const FACELETS_OF_LOCATION = new Map<string, number[]>([
  ...CORNER_POSITIONS.map(([face1, row1, col1, name1, face2, row2, col2, name2, face3, row3, col3, name3]): [string, number[]] => [
    [name1, name2, name3].sort().join(''),
    [faceletIndex(face1, row1, col1), faceletIndex(face2, row2, col2), faceletIndex(face3, row3, col3)],
  ]),
  ...EDGE_POSITIONS.map(([face1, row1, col1, name1, face2, row2, col2, name2]): [string, number[]] => [
    name1 + name2,
    [faceletIndex(face1, row1, col1), faceletIndex(face2, row2, col2)],
  ]),
]);

const hashCode = (hash: string, index: number) => hash.charCodeAt(index) - 'a'.charCodeAt(0);
const cornerLocation = (hash: string, index: number) => CORNER_LOCATIONS[Math.floor(hashCode(hash, index) / ORIENTATIONS_PER_CORNER)];
const countVisibleStickers = (location: string) => [...location].filter(face => VISIBLE_FACES.includes(face)).length;

export const pairKeyOf = (pairColors: readonly string[]) => [...pairColors].sort().join('-');

export function readPairPlacements(facelets: Facelets): PairPlacement[] {
  const state = readHashStateFromFacelets(facelets);
  if (!state) return [];
  const { hash, rotation, eoValue } = state;
  const downColor = effectiveToActualColor(rotation, EFFECTIVE_DOWN_COLOR);
  return getF2LPairStatus(state, downColor).map(({ pairColors, pairIndices: [cornerIndex, edgeIndex], isSolved }) => {
    const edgePosition = hashCode(hash, edgeIndex) % EDGE_LOCATIONS.length;
    const corner = cornerLocation(hash, cornerIndex);
    const edge = EDGE_LOCATIONS[edgePosition];
    return {
      pairColors: [pairColors[0], pairColors[1]],
      isSolved,
      corner,
      cornerSlot: corner.includes('U') ? null : corner.replace('D', ''),
      edge,
      edgeSlot: edge.includes('U') ? null : edge,
      ownSlot: EDGE_LOCATIONS[hashCode(SOLVED_HASH, edgeIndex) % EDGE_LOCATIONS.length],
      isEdgeBad: ((eoValue >> edgePosition) & 1) === 1,
    };
  });
}

export function findPairAlgs(facelets: Facelets, index: F2LScoreIndex): Map<string, Move3x3[][]> {
  const algsByPair = new Map<string, { moves: Move3x3[]; score: number }[]>();
  for (const yRotation of Y_ROTATIONS) {
    const rotation = yRotation ? [yRotation] : [];
    const state = readHashStateFromFacelets(applyMoves(facelets, rotation));
    if (!state) continue;
    for (const query of buildF2LPairQueries(state)) {
      const pairKey = pairKeyOf(query.pairColors);
      const pairAlgs = algsByPair.get(pairKey) ?? [];
      algsByPair.set(pairKey, pairAlgs);
      for (const algMoves of index.matchingF2LAlgs(query)) {
        const moves = cube3x3.combine([...rotation, ...algMoves]);
        pairAlgs.push({ moves, score: index.scoreAlg(moves) });
      }
    }
  }
  return new Map([...algsByPair].map(([pairKey, algs]) =>
    [pairKey, algs.sort((a, b) => a.score - b.score).map(({ moves }) => moves)]));
}

function buildPositionFeatures(pair: PairPlacement, placementsBefore: readonly PairPlacement[], placementsAfter: readonly PairPlacement[]): PositionFeatureValues {
  const { corner, cornerSlot, edge, edgeSlot, ownSlot } = pair;
  const otherPairs = placementsBefore.filter(other => other !== pair && !other.isSolved);
  const findAfter = ({ pairColors }: PairPlacement) => placementsAfter.find(after => pairKeyOf(after.pairColors) === pairKeyOf(pairColors))!;

  const pieceChanges = otherPairs.flatMap(before => {
    const after = findAfter(before);
    return [
      { wasInSlot: before.cornerSlot !== null, isInSlot: after.cornerSlot !== null },
      { wasInSlot: before.edgeSlot !== null, isInSlot: after.edgeSlot !== null },
    ];
  });
  const piecesTakenOut = pieceChanges.filter(({ wasInSlot, isInSlot }) => wasInSlot && !isInSlot).length;
  const piecesPutIn = pieceChanges.filter(({ wasInSlot, isInSlot }) => !wasInSlot && isInSlot).length;
  const countBadEdges = (placements: readonly PairPlacement[]) => placements.filter(placement => placement.isEdgeBad).length;
  const endSlot = findAfter(pair).ownSlot;
  const openSlotsAfter = placementsAfter.filter(after => !after.isSolved).map(after => after.ownSlot);
  const [firstOpenSlot, secondOpenSlot] = openSlotsAfter;
  const areOpenSlotsDiagonal = openSlotsAfter.length === 2 && ![...firstOpenSlot].some(face => secondOpenSlot.includes(face));

  return {
    cornerStickersVisible: countVisibleStickers(corner),
    edgeStickersVisible: countVisibleStickers(edge),
    cornerAtTopFront: corner.includes('U') && corner.includes('F') ? 1 : 0,
    cornerInOwnSlot: cornerSlot === ownSlot ? 1 : 0,
    cornerInOtherSlot: cornerSlot && cornerSlot !== ownSlot ? 1 : 0,
    edgeInOwnSlot: edgeSlot === ownSlot ? 1 : 0,
    edgeInOtherSlot: edgeSlot && edgeSlot !== ownSlot ? 1 : 0,
    edgeIsBad: pair.isEdgeBad ? 1 : 0,
    piecesTakenOut,
    piecesPutIn,
    badF2LEdgeChange: countBadEdges(placementsAfter) - countBadEdges(placementsBefore),
    endsFrontRight: endSlot === 'FR' ? 1 : 0,
    endsFrontLeft: endSlot === 'FL' ? 1 : 0,
    endsBackRight: endSlot === 'BR' ? 1 : 0,
    frontRightOpenAfter: openSlotsAfter.includes('FR') ? 1 : 0,
    frontLeftOpenAfter: openSlotsAfter.includes('FL') ? 1 : 0,
    backRightOpenAfter: openSlotsAfter.includes('BR') ? 1 : 0,
    leavesDiagonalSlots: areOpenSlotsDiagonal ? 1 : 0,
  };
}

export function buildPreviousStepFeatures({ corner, edge }: PairPlacement, previousMoves: readonly Move3x3[]): PreviousStepFeatureValues {
  let pieces = [FACELETS_OF_LOCATION.get(corner)!, FACELETS_OF_LOCATION.get(edge)!];
  const visibleCounts: number[] = [];
  const readLocations = () => pieces.map(facelets => facelets.map(facelet => FACE_NAMES[faceOfSticker(facelet)]).join(''));
  const recordVisibleStickers = () => visibleCounts.push(countVisibleStickers(readLocations().join('')));

  for (const move of previousMoves.toReversed()) {
    if (!cube3x3.isRotation(move)) recordVisibleStickers();
    const stickerMap = getMoveStickerMap(move);
    pieces = pieces.map(facelets => facelets.map(facelet => stickerMap[facelet]));
  }
  recordVisibleStickers();

  return {
    averageVisibleDuringPreviousStep: visibleCounts.reduce((sum, count) => sum + count, 0) / visibleCounts.length,
    inTopLayerBeforePreviousStep: readLocations().filter(location => location.includes('U')).length,
  };
}

export function listPairOptions(facelets: Facelets, index: F2LScoreIndex): PairOption[] {
  const pairAlgs = findPairAlgs(facelets, index);
  const placementsBefore = readPairPlacements(facelets);
  return placementsBefore.filter(pair => !pair.isSolved).flatMap(pair => {
    const moves = pairAlgs.get(pairKeyOf(pair.pairColors))?.[0];
    if (!moves) return [];
    const placementsAfter = readPairPlacements(applyMoves(facelets, moves));
    return [{ pairColors: pair.pairColors, moves, position: buildPositionFeatures(pair, placementsBefore, placementsAfter) }];
  });
}

export function isFreePair({ moves, position }: PairOption): boolean {
  const isInTopLayer = !position.cornerInOwnSlot && !position.cornerInOtherSlot && !position.edgeInOwnSlot && !position.edgeInOtherSlot;
  const turns = moves.filter(move => !cube3x3.isRotation(move));
  const startsWithAUF = cube3x3.layer(turns[0]) === 'U';
  return isInTopLayer && (turns.length <= FREE_PAIR_TURNS || (turns.length === FREE_PAIR_TURNS + 1 && startsWithAUF));
}

export function buildAlgFeatures(moves: readonly Move3x3[]): AlgFeatureValues | null {
  const seconds = estimateF2LSeconds(moves);
  if (seconds === null) return null;
  const turns = moves.filter(move => !cube3x3.isRotation(move));
  return {
    seconds,
    rotations: moves.length - turns.length,
    isShort: cube3x3.count(moves, 'stm') <= SHORT_ALG_TURNS ? 1 : 0,
  };
}

export function choiceProbabilities(preferences: readonly number[]): number[] {
  const highest = Math.max(...preferences);
  const odds = preferences.map(preference => Math.exp(preference - highest));
  const total = odds.reduce((sum, value) => sum + value, 0);
  return odds.map(value => value / total);
}

export const trainedWeights: PairChoiceWeights = f2lPairChoiceWeights;

export function rankF2LPairs(facelets: Facelets, index: F2LScoreIndex, previousMoves: readonly Move3x3[]): RankedPair[] {
  const placements = new Map(readPairPlacements(facelets).map(placement => [pairKeyOf(placement.pairColors), placement]));
  const options = listPairOptions(facelets, index).flatMap(option => {
    const alg = buildAlgFeatures(option.moves);
    const placement = placements.get(pairKeyOf(option.pairColors))!;
    return alg ? [{ ...option, alg, previousStep: buildPreviousStepFeatures(placement, previousMoves) }] : [];
  });
  const probabilities = choiceProbabilities(options.map(({ alg, position, previousStep }) => {
    const values: PairChoiceFeatureValues = { ...alg, ...position, ...previousStep };
    return PAIR_CHOICE_FEATURES.reduce((sum, feature) => sum + trainedWeights[feature] * values[feature], 0);
  }));
  return options
    .map((option, optionIndex) => ({ ...option, probability: probabilities[optionIndex] }))
    .sort((a, b) => b.probability - a.probability);
}
