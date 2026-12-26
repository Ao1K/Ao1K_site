import type { FeedbackNote, ReviewFeedback } from '../../components/recon/FeedbackNotes';
import { FEEDBACK_CATEGORY_ORDER, type FeedbackCategory } from '../../utils/sharedConstants';
import { cube3x3, type Layer3x3, type Move3x3, type Rotation3x3 } from '../../utils/parser/cube3x3';
import { INSERT_PAIR_LABEL, labelF2lAlg, PAIRED_LABELS, type F2lSegment } from '../algs/f2lLabeling';
import { calcCrossColorsSolved, effectiveToActualColor, readHashStateFromFacelets } from './cubeHashState';
import { applyMoves, solvedFacelets, toSimpleCubeState, type Facelets } from './faceletCube';
import { findPairAlgs, isFreePair, listPairOptions, pairKeyOf, readPairPlacements } from './f2lPairChoice';
import { reviewPairChoice, type PairChoiceReview } from './f2lPairChoiceReview';
import type { Color } from './SimpleCube';
import type { F2LScoreIndex } from './f2lPairLookup';
import { estimateF2LSeconds } from './F2LSpeedEstimator';
import { splitAuf } from './LLEstimator';
import { LESSON_URLS } from './lessonLinks';
import { cleanRedundantMoves, removeRedundantMoves, reviewRedundantMoves, MAX_ORDINARY_REDUNDANT_MOVES, type CleanedMove, type MistakeCount, type RedundancyReview } from './redundantMoves';

export interface F2LAttempt {
  startLineIndex: number;
  earlierMoveCount: number;
  movesBefore: readonly Move3x3[];
  previousStepMoves: readonly Move3x3[];
  moves: readonly Move3x3[];
}

export interface F2LRevision {
  moves: Move3x3[];
  changedStart: number;
  changedEnd: number;
}

export interface F2LReview extends ReviewFeedback {
  startLineIndex: number;
  earlierMoveCount: number;
  redundancy: RedundancyReview;
  revision: F2LRevision | null;
  solutions: Move3x3[][];
  pairChoice: PairChoiceReview | null;
}

interface F2LProgress {
  downColor: string;
  solvedPairs: ReadonlySet<string>;
  hasSolvedEO: boolean;
}

interface TimedSolution {
  moves: Move3x3[];
  seconds: number;
}

interface PairStep {
  moves: Move3x3[];
  lineIndexes: number[];
}

interface PairSteps {
  startedPaired: boolean;
  pairing: PairStep;
  insert: PairStep;
}

interface PairSolve {
  cleanedLine: readonly CleanedMove[];
  facelets: Facelets;
  before: F2LProgress;
  pairKey: string;
  user: TimedSolution;
  known: TimedSolution[];
  index: F2LScoreIndex;
}

interface SolutionReview {
  category: FeedbackCategory;
  notes: FeedbackNote[];
  revision: F2LRevision | null;
  solutions: Move3x3[][];
}

type Revision = Pick<SolutionReview, 'notes' | 'revision'>;

type FasterInsert = Revision & TimedSolution;

const EFFECTIVE_DOWN_COLOR = 'yellow';
const MAX_TIMED_ALGS = 16;
const MAX_SHOWN_SOLUTIONS = 4;
const MAX_MISSES = 2;
const SHORT_SOLUTION_TURNS = 5;
const MIN_TURNS_SAVED = 2;
const RULD_LAYERS: readonly Layer3x3[] = ['R', 'U', 'L', 'D'];
// the speed estimator had very few of these moves to learn from, so its times for them aren't reliable.
const LAYERS_WITH_LITTLE_TIMING_DATA:readonly Layer3x3[] = ['M', 'E', 'S', 'B'];
const SECONDS_LOST_CEILINGS: readonly [FeedbackCategory, number][] = [
  ['great', 0.15],
  ['good', 0.3],
  ['okay', 0.55],
];
const SPEED_COMPARISONS: Record<FeedbackCategory, string> = {
  great: 'About as fast as',
  good: 'A little slower than',
  okay: 'Slower than',
  bad: 'Much slower than',
};

const SLOT_STICKER_POSITIONS: Record<string, readonly number[]> = {
  FR: [23, 30, 11, 26, 33],
  FL: [21, 50, 9, 24, 53],
  BR: [39, 32, 17, 42, 35],
  BL: [41, 48, 15, 44, 51],
};

const formatNormalized = (moves: readonly Move3x3[]) => cube3x3.format(cube3x3.normalize(moves));
const countTurns = (moves: readonly Move3x3[]) => cube3x3.count(moves, 'stm');
const countQuarterTurns = (moves: readonly Move3x3[]) => cube3x3.count(moves, 'qtm');
const countRotations = (moves: readonly Move3x3[]) => moves.filter(move => cube3x3.isRotation(move)).length;
const usesOnlyRULD = (moves: readonly Move3x3[]) => moves.every(move => RULD_LAYERS.includes(cube3x3.layer(move)));
const pluralTimes = (count: number) => `${count} time${count === 1 ? '' : 's'}`;
const rankOf = (category: FeedbackCategory) => FEEDBACK_CATEGORY_ORDER.indexOf(category);

function usesKeyhole(moves: readonly Move3x3[]): boolean {
  const layers = moves.map(move => cube3x3.layer(move));
  // U and D turns next to each other can be done in either order, so a U beside a D can hide the keyhole pattern.
  const withoutUBesideD =moves.filter((_, index) =>
    layers[index] !== 'U' || (layers[index - 1] !== 'D' && layers[index + 1] !== 'D'));
  return labelF2lAlg(withoutUBesideD)?.some(row => row.name === 'Keyhole') ?? false;
}

function trimFinalAUF(moves: readonly Move3x3[]): Move3x3[] {
  const { start, body } = splitAuf(moves);
  const endsWithUThenD = body.length > 1 && cube3x3.layer(body.at(-1)!) === 'D' && cube3x3.layer(body.at(-2)!) === 'U';
  return [...start, ...(endsWithUThenD ? body.toSpliced(-2, 1) : body)];
}

function formatWithoutAngle(moves: readonly Move3x3[]): string {
  let turns: Move3x3[] = [];
  for (const move of moves.toReversed()) {
    if (cube3x3.isRotation(move)) {
      const [undoneRotation] = cube3x3.invert([move]) as Rotation3x3[];
      turns = cube3x3.rotate(turns, undoneRotation);
    } else {
      turns.unshift(move);
    }
  }
  return formatNormalized(turns);
}

function findGoodSolutions({ user, known }: PairSolve): Map<string, Move3x3[]> {
  const fastestSeconds = Math.min(user.seconds, known[0].seconds);
  const goodSolutions = new Map<string, Move3x3[]>();
  for (const { moves, seconds } of known) {
    const key = formatWithoutAngle(moves);
    if (!goodSolutions.has(key) && gradeSeconds(seconds, fastestSeconds) === 'great') goodSolutions.set(key, moves);
  }
  return goodSolutions;
}

function compareToGoodSolutions({ user, known }: PairSolve, category: FeedbackCategory, goodSolutions: ReadonlyMap<string, Move3x3[]>): FeedbackNote {
  const userKey = formatWithoutAngle(user.moves);
  const hasOtherGoodSolution = [...goodSolutions.keys()].some(key => key !== userKey);
  const comparison = SPEED_COMPARISONS[category];

  if (hasOtherGoodSolution) {
    return { category, text: `${comparison} ${category === 'great' ? 'other good solutions to this pair' : 'other solutions to this pair'}` };
  }
  if (category !== 'great') return { category, text: `${comparison} the same solution from a better angle` };

  const isKnown = known.some(({ moves }) => formatWithoutAngle(moves) === userKey);
  return { category, text: isKnown ? 'The only good solution to this pair' : 'Faster than any known solution to this pair' };
}

function readProgress(facelets: Facelets): F2LProgress | null {
  const state = readHashStateFromFacelets(facelets);
  const rotatedState = readHashStateFromFacelets(applyMoves(facelets, ['y']));
  if (!state) return null;
  const downColor = effectiveToActualColor(state.rotation, EFFECTIVE_DOWN_COLOR);
  if (!calcCrossColorsSolved(state).includes(downColor)) return null;
  return {
    downColor,
    solvedPairs: new Set(readPairPlacements(facelets).filter(pair => pair.isSolved).map(pair => pairKeyOf(pair.pairColors))),
    hasSolvedEO: state.eoValue === 0 || rotatedState?.eoValue === 0,
  };
}

const keepsProgress = (before: F2LProgress, after: F2LProgress | null): after is F2LProgress =>
  after !== null && after.downColor === before.downColor && [...before.solvedPairs].every(pair => after.solvedPairs.has(pair));

function gradeSeconds(seconds: number, bestSeconds: number): FeedbackCategory {
  const secondsLost = seconds - bestSeconds;
  return SECONDS_LOST_CEILINGS.find(([, ceiling]) => secondsLost <= ceiling)?.[0] ?? 'bad';
}

function timeSolutions(algs: readonly Move3x3[][], userMoves: readonly Move3x3[]): TimedSolution[] {
  const uniqueAlgs = [...new Map(algs.map(moves => [formatNormalized(moves), moves])).values()];
  const userLayers = new Set(userMoves.map(move => cube3x3.layer(move)));
  const reliablyTimedAlgs = uniqueAlgs.filter(moves => moves.every(move => {
    const layer = cube3x3.layer(move);
    return !LAYERS_WITH_LITTLE_TIMING_DATA.includes(layer) || userLayers.has(layer);
  }));
  return (reliablyTimedAlgs.length > 0 ? reliablyTimedAlgs : uniqueAlgs)
    .slice(0, MAX_TIMED_ALGS)
    .flatMap(moves => {
      const seconds = estimateF2LSeconds(moves);
      return seconds === null ? [] : [{ moves, seconds }];
    })
    .sort((a, b) => a.seconds - b.seconds);
}

function readUnsolvedSlots(facelets: Facelets, before: F2LProgress, pairKey: string): Map<string, string> {
  const otherSlots = readPairPlacements(facelets)
    .map(({ pairColors, ownSlot }) => ({ slotPair: pairKeyOf(pairColors), ownSlot }))
    .filter(({ slotPair }) => slotPair !== pairKey && !before.solvedPairs.has(slotPair));
  return new Map(otherSlots.map(({ slotPair, ownSlot }) =>
    [slotPair, SLOT_STICKER_POSITIONS[ownSlot].map(position => facelets[position]).sort((a, b) => a - b).join(',')]));
}

function listUsedSlots({ facelets, before, pairKey }: PairSolve, moves: readonly Move3x3[]): string[] {
  const contentsBefore = readUnsolvedSlots(facelets, before, pairKey);
  const contentsAfter = readUnsolvedSlots(applyMoves(facelets, moves), before, pairKey);
  return [...contentsBefore].filter(([slot, contents]) => contentsAfter.get(slot) !== contents).map(([slot]) => slot);
}

function buildRevision(userMoves: readonly Move3x3[], revisedMoves: readonly Move3x3[]): F2LRevision {
  const user = cube3x3.normalize(userMoves);
  const moves = cube3x3.normalize(revisedMoves);
  const shortest = Math.min(user.length, moves.length);
  let sameAtStart = 0;
  while (sameAtStart < shortest && user[sameAtStart] === moves[sameAtStart]) sameAtStart++;
  let sameAtEnd = 0;
  while (sameAtEnd < shortest - sameAtStart && user.at(-1 - sameAtEnd) === moves.at(-1 - sameAtEnd)) sameAtEnd++;
  return { moves, changedStart: sameAtStart, changedEnd: moves.length - sameAtEnd };
}

function findUnneededEOChange({ facelets, pairKey, user, known }: PairSolve): FeedbackNote | null {
  const pair = readPairPlacements(facelets).find(({ pairColors }) => pairKeyOf(pairColors) === pairKey);
  if (!pair || pair.isEdgeBad || usesOnlyRULD(user.moves)) return null;

  const bestSeconds = known[0].seconds;
  const userRank = rankOf(gradeSeconds(user.seconds, bestSeconds));
  const hasBetterRULD = known.some(({ moves, seconds }) => usesOnlyRULD(moves) && rankOf(gradeSeconds(seconds, bestSeconds)) < userRank);
  if (!hasBetterRULD) return null;

  const mistake = countRotations(user.moves) > 0 ? 'No need to rotate' : 'Only needed R, U, L, and D moves';
  return { category: userRank >= rankOf('okay') ? 'bad' : 'okay', text: [`${mistake}, since this was a `, { text: 'good edge', href: LESSON_URLS.eoEfficiency }] };
}

function splitWherePaired({ facelets, before, pairKey, cleanedLine }: PairSolve): PairSteps | null {
  const pair = readPairPlacements(facelets).find(({ pairColors }) => pairKeyOf(pairColors) === pairKey);
  if (!pair) return null;

  const [firstColor, secondColor] = pair.pairColors.map(color => color[0].toUpperCase() as Color);
  const cleanedMoves = cleanedLine.map(({ move }) => move);
  const rows = labelF2lAlg(cleanedMoves, toSimpleCubeState(facelets), [firstColor, secondColor]) ?? [];
  const segments = rows.flatMap(row => row.segments);
  const pairedAt = segments.findIndex(({ label }) => label !== undefined && PAIRED_LABELS.has(label));
  const startedPaired = pairedAt < 0;
  const insertStart = startedPaired ? segments.findIndex(({ label }) => label === INSERT_PAIR_LABEL) : pairedAt + 1;
  if (insertStart < 0) return null;

  const finalAUFStart = cleanedMoves.length - splitAuf(cleanedMoves).end.length;
  const toStep = (stepSegments: readonly F2lSegment[]): PairStep => ({
    moves: stepSegments.flatMap(({ moves }) => moves),
    lineIndexes: stepSegments
      .flatMap(({ rawIndices }) => rawIndices ?? [])
      .filter(cleanedIndex => cleanedIndex < finalAUFStart)
      .flatMap(cleanedIndex => cleanedLine[cleanedIndex].lineIndexes),
  });
  const pairing = toStep(segments.slice(0, insertStart));
  if (!keepsProgress(before, readProgress(applyMoves(facelets, pairing.moves)))) return null;
  return { startedPaired, pairing, insert: toStep(segments.slice(insertStart)) };
}

function findFasterInsert({ facelets, pairKey, index }: PairSolve, { startedPaired, pairing, insert }: PairSteps): FasterInsert | null {
  const pairedFacelets = applyMoves(facelets, pairing.moves);
  const pairedOption = listPairOptions(pairedFacelets, index).find(option => pairKeyOf(option.pairColors) === pairKey);
  if (!pairedOption) return null;

  const moves = removeRedundantMoves([...pairing.moves, ...pairedOption.moves]);
  const seconds = estimateF2LSeconds(moves);
  if (seconds === null) return null;

  const pairingNote: FeedbackNote = { category: 'good', text: 'Paired the pieces well' };
  const insertNote: FeedbackNote = {
    category: 'okay',
    text: ['Could have ', { text: 'inserted the pair', href: LESSON_URLS.insertPair }, ' better'],
    moveIndexes: insert.lineIndexes,
  };
  return {
    moves,
    seconds,
    notes: startedPaired ? [insertNote] : [pairingNote, insertNote],
    revision: {
      moves: cube3x3.normalize(moves),
      changedStart: Math.max(0, moves.length - pairedOption.moves.length),
      changedEnd: moves.length,
    },
  };
}

function findInefficientInsert(solve: PairSolve): Revision | null {
  const { user } = solve;
  const steps = splitWherePaired(solve);
  const fasterInsert = steps && findFasterInsert(solve, steps);
  if (!fasterInsert) return null;

  const { moves, seconds, notes, revision } = fasterInsert;
  const isMoreEfficient = seconds < user.seconds && countQuarterTurns(moves) < countQuarterTurns(user.moves);
  const addsRotation = countRotations(moves) > countRotations(user.moves);
  return isMoreEfficient && !addsRotation ? { notes, revision } : null;
}

function findRevision(solve: PairSolve): Revision | null {
  const { user, known } = solve;
  const bestSeconds = known[0].seconds;
  const userRank = rankOf(gradeSeconds(user.seconds, bestSeconds));
  const isWorthwhile = (seconds: number) => {
    const rank = rankOf(gradeSeconds(seconds, bestSeconds));
    return rank < userRank && rank <= rankOf('good');
  };

  const steps = splitWherePaired(solve);
  if (!steps || steps.startedPaired) return null;
  const { pairing, insert } = steps;

  const fasterInsert = findFasterInsert(solve, steps);
  if (fasterInsert && isWorthwhile(fasterInsert.seconds)) {
    return { notes: fasterInsert.notes, revision: fasterInsert.revision };
  }

  const insertBody = splitAuf(insert.moves).body;
  const fasterPairing = known.find(({ moves }) => formatNormalized(moves).endsWith(` ${formatNormalized(insertBody)}`));
  if (fasterPairing && isWorthwhile(fasterPairing.seconds)) {
    return {
      notes: [
        { category: 'good', text: 'Inserted the pair well' },
        {
          category: 'okay',
          text: 'Could have paired the pieces better',
          moveIndexes: pairing.lineIndexes,
        },
      ],
      revision: {
        moves: cube3x3.normalize(fasterPairing.moves),
        changedStart: 0,
        changedEnd: fasterPairing.moves.length - insertBody.length,
      },
    };
  }
  return null;
}

function findMisses(solve: PairSolve): FeedbackNote[] {
  const { facelets, pairKey, user, known, index } = solve;
  const [best] = known;
  const userRank = rankOf(gradeSeconds(user.seconds, best.seconds));
  const fasterSolutions = known.filter(({ seconds }) => rankOf(gradeSeconds(seconds, best.seconds)) < userRank);
  const startOption = listPairOptions(facelets, index).find(({ pairColors }) => pairKeyOf(pairColors) === pairKey);
  const missCategory: FeedbackCategory = userRank >= rankOf('okay') ? 'bad' : 'okay';
  const misses: FeedbackNote[] = [];

  // suggest keyhole more readily when the corner is already solved. Otherwise, only suggest it when it's the fastest solution.
  const isCornerSolvedKeyhole =startOption?.position.cornerInOwnSlot === 1;
  const keyholeCandidates = isCornerSolvedKeyhole ? fasterSolutions : [best];
  const missedKeyhole = !usesKeyhole(user.moves) && keyholeCandidates.some(({ moves }) => usesKeyhole(moves));
  if (missedKeyhole) misses.push({ category: missCategory, text: ['Missed ', { text: 'keyhole', href: LESSON_URLS.keyhole }] });

  const userTurns = countTurns(user.moves);
  const fewestTurns = Math.min(...fasterSolutions.map(({ moves }) => countTurns(moves)));
  if (startOption && isFreePair(startOption) && userTurns > countTurns(startOption.moves)) {
    misses.push({ category: missCategory, text: `This was a free pair, solvable in ${countTurns(startOption.moves)} moves` });
  } else if (!missedKeyhole && fewestTurns <= SHORT_SOLUTION_TURNS && userTurns - fewestTurns >= MIN_TURNS_SAVED) {
    misses.push({ category: missCategory, text: `Missed a ${fewestTurns}-move solution` });
  }

  const pair = readPairPlacements(facelets).find(({ pairColors }) => pairKeyOf(pairColors) === pairKey);
  const isEdgeGood = pair !== undefined && !pair.isEdgeBad;
  const userRotations = countRotations(user.moves);
  const bestRotations = countRotations(best.moves);
  if (isEdgeGood && userRotations > bestRotations) {
    const needed = bestRotations === 0 ? 'the fastest solution has no rotations' : `the fastest solution only needs ${bestRotations}`;
    misses.push({ category: 'okay', text: [{ text: 'Rotated', href: LESSON_URLS.eoRotations }, ` ${pluralTimes(userRotations)}, but ${needed}`] });
  }

  const userSlots = listUsedSlots(solve, user.moves);
  const usesNewSlot = listUsedSlots(solve, best.moves).some(slot => !userSlots.includes(slot));
  if (!missedKeyhole && usesNewSlot) misses.push({ category: 'okay', text: 'Could have used an unsolved slot to solve this faster' });

  return misses;
}

function reviewSolution(solve: PairSolve): SolutionReview {
  const { facelets, before, user, known } = solve;
  const [best] = known;
  const speedCategory = gradeSeconds(user.seconds, best.seconds);
  const endsWithEO = (moves: readonly Move3x3[]) => readProgress(applyMoves(facelets, moves))?.hasSolvedEO ?? false;
  const gainsEO = !before.hasSolvedEO && endsWithEO(user.moves) && !endsWithEO(best.moves);
  const category = gainsEO ? FEEDBACK_CATEGORY_ORDER[Math.max(rankOf(speedCategory) - 1, 0)] : speedCategory;

  const goodSolutions = findGoodSolutions(solve);
  const speedNote = compareToGoodSolutions(solve, speedCategory, goodSolutions);
  const strengths: FeedbackNote[] = gainsEO ? [{ category: 'great', text: 'Solved EO along with the pair' }] : [];

  const inefficientInsert = category === 'great' && !gainsEO ? findInefficientInsert(solve) : null;
  if (inefficientInsert) return { category: 'good', ...inefficientInsert, solutions: [] };

  if (category === 'great') {
    if (usesKeyhole(user.moves)) strengths.push({ category: 'great', text: 'Good use of keyhole' });
    return { category, notes: [...strengths, speedNote], revision: null, solutions: [] };
  }

  const unneededEOChange = gainsEO ? null : findUnneededEOChange(solve);
  const revision = unneededEOChange ? null : findRevision(solve);
  if (revision) return { category, notes: [...strengths, ...revision.notes], revision: revision.revision, solutions: [] };

  const misses = unneededEOChange ? [unneededEOChange] : findMisses(solve).slice(0, MAX_MISSES);
  return {
    category,
    notes: [...strengths, ...misses, speedNote],
    revision: null,
    solutions: [...goodSolutions.values()].slice(0, MAX_SHOWN_SOLUTIONS),
  };
}

function gradeAttempt(solution: SolutionReview, mistakeCount: MistakeCount, pairChoice: PairChoiceReview | null): FeedbackCategory {
  if (mistakeCount.moves > MAX_ORDINARY_REDUNDANT_MOVES) return 'bad';
  const steps = rankOf(solution.category) + mistakeCount.groups + (pairChoice?.category === 'bad' ? 1 : 0);
  return FEEDBACK_CATEGORY_ORDER[Math.min(steps, FEEDBACK_CATEGORY_ORDER.length - 1)];
}

export function reviewF2L(
  { startLineIndex, earlierMoveCount, movesBefore, previousStepMoves, moves }: F2LAttempt,
  index: F2LScoreIndex | null,
): F2LReview {
  const redundancy = reviewRedundantMoves(moves);
  const withoutComparison = (reason: string | null): F2LReview => ({
    category: redundancy.mistakeCount.moves > MAX_ORDINARY_REDUNDANT_MOVES ? 'bad' : null,
    notes: [...(reason ? [{ category: null, text: reason }] : []), ...redundancy.notes],
    startLineIndex,
    earlierMoveCount,
    redundancy,
    revision: null,
    solutions: [],
    pairChoice: null,
  });

  const facelets = applyMoves(solvedFacelets(), movesBefore);
  const before = readProgress(facelets);
  const after = readProgress(applyMoves(facelets, moves));
  if (!index || !before || !keepsProgress(before, after)) return withoutComparison(null);

  const newPairs = [...after.solvedPairs].filter(pair => !before.solvedPairs.has(pair));
  if (newPairs.length > 1) return withoutComparison(`Can't compare lines that solve multiple pairs yet`);
  if (newPairs.length === 0) return withoutComparison(null);

  const [pairKey] = newPairs;
  const cleanedLine = cleanRedundantMoves(moves).moves;
  const cleanedMoves = cleanedLine.map(({ move }) => move);
  const userMoves = trimFinalAUF(cleanedMoves);
  const userSeconds = estimateF2LSeconds(userMoves);
  const known = timeSolutions(findPairAlgs(facelets, index).get(pairKey) ?? [], userMoves);
  const pairChoice = reviewPairChoice(facelets, pairKey, index, previousStepMoves);
  if (known.length === 0) return { ...withoutComparison('No known solutions to compare against'), pairChoice };
  if (userSeconds === null) return { ...withoutComparison(`Can't estimate how fast this solution is`), pairChoice };

  const solution = reviewSolution({ cleanedLine, facelets, before, pairKey, user: { moves: userMoves, seconds: userSeconds }, known, index });
  const isOnlyRedundant = redundancy.mistakeCount.groups > 0 && solution.category === 'great';
  return {
    category: gradeAttempt(solution, redundancy.mistakeCount, pairChoice),
    notes: [...solution.notes, ...redundancy.notes],
    startLineIndex,
    earlierMoveCount,
    redundancy,
    revision: isOnlyRedundant ? buildRevision(moves, cleanedMoves) : solution.revision,
    solutions: solution.solutions,
    pairChoice,
  };
}
