import { applyMoves, faceOfSticker, solvedFacelets } from './faceletCube';
import type { Facelets } from './faceletCube';
import { calcCrossColorsSolved, FACE_COLOR_NAMES, getF2LPairStatus, readHashStateFromFacelets } from './cubeHashState';
import { applyMovesSafely } from './crossAutocomplete';
import { bestContinuationScore, rateCrossSolutions, Y_ROTATIONS } from './crossContinuations';
import type { RatedCrossSolution } from './crossContinuations';
import type { F2LScoreIndex } from './f2lPairLookup';
import { reviewRedundantMoves, type RedundancyReview } from './redundantMoves';
import { cube3x3 } from '../../utils/parser/cube3x3';
import type { Move3x3, Rotation3x3 } from '../../utils/parser/cube3x3';
import type { FeedbackNote, ReviewFeedback } from '../../components/recon/FeedbackNotes';
import type { FeedbackCategory } from '../../utils/sharedConstants';

export type CrossPickCategory = 'fewestMoves' | 'fastest' | 'easiestContinuation';

type ContinuationFeedbackCategory = Exclude<FeedbackCategory, 'bad'>;

export interface ReviewedCross {
  solution: RatedCrossSolution;
  shownMoves: Move3x3[];
  continuationDisturbance: number;
  isUserCross: boolean;
}

export interface CrossPick {
  categories: CrossPickCategory[];
  cross: ReviewedCross;
}

export interface CrossReview extends ReviewFeedback {
  redundancy: RedundancyReview;
  picks: CrossPick[];
  others: ReviewedCross[];
}

const POOL_SIZE = 20;
const DISTURBANCE_WEIGHT = 0.4;
const D_CENTER_FACELET = 13;
const ROTATIONS_TO_D: readonly Rotation3x3[][] = [[], ['x'], ["x'"], ['x2'], ['z'], ["z'"]];

const CONTINUATION_GAP_CEILINGS: readonly [ContinuationFeedbackCategory, number][] = [
  ['great', 0.15],
  ['good', 0.35],
];
const CONTINUATION_NOTES: Record<ContinuationFeedbackCategory, string> = {
  great: 'Great continuation compared to alternatives',
  good: 'Average continuation compared to alternatives',
  okay: 'Weaker continuation than alternatives',
};
const RATING_MATRIX: Record<FeedbackCategory, Record<ContinuationFeedbackCategory, FeedbackCategory>> = {
  // format is:
  // move: continuation
  great: { great: 'great', good: 'great', okay: 'good' },
  good:  { great: 'great',  good: 'good',  okay: 'okay' },
  okay:  { great: 'good',  good: 'okay',  okay: 'bad' },
  bad:   { great: 'okay',   good: 'bad',   okay: 'bad' },
};

const solvedCrossColors = (facelets: Facelets): string[] => {
  const state = readHashStateFromFacelets(facelets);
  return state ? calcCrossColorsSolved(state) : [];
};

const downColor = (facelets: Facelets) => FACE_COLOR_NAMES[faceOfSticker(facelets[D_CENTER_FACELET])];

const rotationToDown = (facelets: Facelets, color: string) =>
  ROTATIONS_TO_D.find(rotation => downColor(applyMoves(facelets, rotation)) === color)!;

export interface CrossLine {
  lineIndex: number;
  faceletsBeforeLine: Facelets;
  crossColor: string;
}

export function findCrossLine(scrambleMoves: readonly Move3x3[], solutionLines: readonly (readonly Move3x3[])[]): CrossLine | null {
  let facelets = applyMovesSafely(solvedFacelets(), scrambleMoves);
  if (!facelets || solvedCrossColors(facelets).length > 0) return null;

  for (let lineIndex = 0; lineIndex < solutionLines.length; lineIndex++) {
    const next = applyMovesSafely(facelets, solutionLines[lineIndex]);
    if (!next) return null;
    const [crossColor] = solvedCrossColors(next);
    if (crossColor) return { lineIndex, faceletsBeforeLine: facelets, crossColor };
    facelets = next;
  }
  return null;
}

function continuationDisturbance({ continuationPair, pairDisturbances }: RatedCrossSolution): number {
  const disturbance = continuationPair && pairDisturbances.find(({ pairColors }) =>
    pairColors.every(color => continuationPair.includes(color)));
  return disturbance?.count ?? Infinity;
}

const lowest = <T>(items: T[], compare: (a: T, b: T) => number): T =>
  items.reduce((best, item) => compare(item, best) < 0 ? item : best);

const easeScore = ({ solution, continuationDisturbance }: ReviewedCross) =>
  // solution.continuationScore + DISTURBANCE_WEIGHT * continuationDisturbance;
  continuationDisturbance;

function groupPicks(bestByCategory: [CrossPickCategory, ReviewedCross][]): CrossPick[] {
  const picks: CrossPick[] = [];
  for (const [category, cross] of bestByCategory) {
    const existing = picks.find(pick => pick.cross === cross);
    if (existing) existing.categories.push(category);
    else picks.push({ categories: [category], cross });
  }
  return picks;
}

interface UserCrossScores {
  moveCount: number;
  solvedPairCount: number;
  continuationScore: number;
}

const pluralMoves = (count: number) => `${count} move${count === 1 ? '' : 's'}`;

function crossPlusOneMoveCount({ cross, solvedPairs, continuation }: RatedCrossSolution): number {
  if (solvedPairs.length > 0) return cross.length;
  return continuation.length > 0 ? cross.length + cube3x3.count(continuation, 'stm') : Infinity;
}

function buildXCrossMoveNote(moveCount: number, alternatives: readonly ReviewedCross[]): FeedbackNote {
  const fewestCrossPlusOneMoves = Math.min(...alternatives.map(({ solution }) => crossPlusOneMoveCount(solution)));
  if (fewestCrossPlusOneMoves === Infinity) {
    return { category: null, text: "Can't compare xcross move count" };
  }
  const moveGap = moveCount - fewestCrossPlusOneMoves;
  const text = moveGap === 0
    ? 'Same move count as shortest cross+1'
    : `${pluralMoves(Math.abs(moveGap))} ${moveGap < 0 ? 'fewer than' : 'more than'} shortest cross+1`;
  return { category: categorizeExtraMoves(moveGap), text };
}

const categorizeExtraMoves = (extraMoves: number): FeedbackCategory =>
  extraMoves <= 0 ? 'great' : extraMoves === 1 ? 'good' : extraMoves === 2 ? 'okay' : 'bad';

function categorizeContinuationGap(gap: number | null): ContinuationFeedbackCategory | null {
  if (gap === null || !Number.isFinite(gap)) return null;
  return CONTINUATION_GAP_CEILINGS.find(([, ceiling]) => gap <= ceiling)?.[0] ?? 'okay';
}

function rateCross(moveCategory: FeedbackCategory | null, continuationCategory: ContinuationFeedbackCategory | null): FeedbackCategory | null {
  if (!moveCategory || !continuationCategory) return moveCategory;
  return RATING_MATRIX[moveCategory][continuationCategory];
}

function buildCrossFeedback(
  user: UserCrossScores,
  alternatives: readonly ReviewedCross[],
  otherCrosses: readonly ReviewedCross[],
): ReviewFeedback {
  const comparable = otherCrosses.filter(({ solution }) => solution.solvedPairs.length >= user.solvedPairCount);
  const fastestComparable = comparable.length > 0
    ? lowest(comparable, (a, b) => a.solution.totalScore - b.solution.totalScore)
    : null;
  const continuationGap = fastestComparable && user.continuationScore - fastestComparable.solution.continuationScore;
  const continuationCategory = categorizeContinuationGap(continuationGap);
  const continuationNotes: FeedbackNote[] = continuationCategory
    ? [{ category: continuationCategory, text: CONTINUATION_NOTES[continuationCategory] }]
    : [];

  if (user.solvedPairCount > 1) {
    const crossName = `${'x'.repeat(user.solvedPairCount)}cross`;
    const moveCountNote: FeedbackNote = { category: null, text: `Can't compare ${crossName} move count yet` };
    return { category: null, notes: [moveCountNote, ...continuationNotes] };
  }

  if (user.solvedPairCount === 1) {
    const moveCountNote = buildXCrossMoveNote(user.moveCount, otherCrosses);
    return { category: rateCross(moveCountNote.category, continuationCategory), notes: [moveCountNote, ...continuationNotes] };
  }

  const optimalLength = Math.min(...alternatives.map(({ solution }) => solution.cross.length));
  const extraMoves = user.moveCount - optimalLength;
  const moveCountNote: FeedbackNote = {
    category: categorizeExtraMoves(extraMoves),
    text: extraMoves <= 0 ? 'Move-optimal' : `${pluralMoves(extraMoves)} over optimal`,
  };

  return { category: rateCross(moveCountNote.category, continuationCategory), notes: [moveCountNote, ...continuationNotes] };
}

function scoreUserCross(
  crossLine: CrossLine,
  userLine: readonly Move3x3[],
  userCrossMoves: readonly Move3x3[],
  index: F2LScoreIndex,
): UserCrossScores {
  const faceletsAfterLine = applyMoves(crossLine.faceletsBeforeLine, userLine);
  const crossDown = applyMoves(faceletsAfterLine, rotationToDown(faceletsAfterLine, crossLine.crossColor));
  return {
    moveCount: cube3x3.count(userCrossMoves, 'stm'),
    solvedPairCount: countSolvedPairs(faceletsAfterLine, crossLine.crossColor),
    continuationScore: bestContinuationScore(crossDown, index),
  };
}

function countSolvedPairs(facelets: Facelets, crossColor: string): number {
  const state = readHashStateFromFacelets(facelets);
  return state
    ? getF2LPairStatus(state, crossColor).filter(pair => pair.isSolved).length
    : 0;
}

export function hasCrossFeedback(scrambleMoves: readonly Move3x3[], solutionLines: readonly (readonly Move3x3[])[]): boolean {
  const crossLine = findCrossLine(scrambleMoves, solutionLines);
  if (!crossLine) return false;
  const faceletsAfterLine = applyMoves(crossLine.faceletsBeforeLine, solutionLines[crossLine.lineIndex]);

  // max pairs solved for feedback. Any more, and we can't give good feedback currently.
  const MAX_PAIRS = 1
  return countSolvedPairs(faceletsAfterLine, crossLine.crossColor) <= MAX_PAIRS;
}

const CROSS_CACHE_SIZE = 8;
const crossSolutionCache = new WeakMap<F2LScoreIndex, Map<string, RatedCrossSolution[]>>();

function rateCrossSolutionsCached(crossDownFacelets: Facelets, index: F2LScoreIndex): RatedCrossSolution[] {
  const solutionsByState = crossSolutionCache.get(index) ?? new Map<string, RatedCrossSolution[]>();
  crossSolutionCache.set(index, solutionsByState);

  const stateKey = crossDownFacelets.join(',');
  const cached = solutionsByState.get(stateKey);
  if (cached) return cached;

  const solutions = rateCrossSolutions(crossDownFacelets, index, { limit: Infinity, yRotations: Y_ROTATIONS });
  if (solutionsByState.size >= CROSS_CACHE_SIZE) {
    const oldestKey = solutionsByState.keys().next().value!;
    solutionsByState.delete(oldestKey);
  }
  solutionsByState.set(stateKey, solutions);
  return solutions;
}

function leadingRotations(moves: readonly Move3x3[]): Rotation3x3[] {
  const rotations: Rotation3x3[] = [];
  for (const move of moves) {
    if (!cube3x3.isRotation(move)) break;
    rotations.push(move);
  }
  return rotations;
}

function reviewCrossRedundancy(userLine: readonly Move3x3[], inspectionRotationCount: number): RedundancyReview {
  const { notes, mistakeCount } = reviewRedundantMoves(userLine.slice(inspectionRotationCount));
  const notesForFullLine = notes.map(note => ({
    ...note,
    moveIndexes: note.moveIndexes?.map(index => index + inspectionRotationCount),
  }));
  return { moves: userLine, notes: notesForFullLine, mistakeCount };
}

export function reviewCross(crossLine: CrossLine, userLine: readonly Move3x3[], index: F2LScoreIndex): CrossReview | null {
  const userRotations = leadingRotations(userLine);
  const userOrientation = applyMoves(crossLine.faceletsBeforeLine, userRotations);
  const extraRotation = rotationToDown(userOrientation, crossLine.crossColor);
  const setupMoves = [...userRotations, ...extraRotation];

  const userEndFacelets = applyMoves(crossLine.faceletsBeforeLine, [...userLine, ...extraRotation]);
  const matchesUserCross = (yRotation: Rotation3x3 | null, shownMoves: readonly Move3x3[]) => {
    const userFaceletsAtAngle = applyMoves(userEndFacelets, yRotation ? [yRotation] : []);
    const crossFacelets = applyMoves(crossLine.faceletsBeforeLine, shownMoves);
    return crossFacelets.every((sticker, position) => sticker === userFaceletsAtAngle[position]);
  };

  const crosses: ReviewedCross[] = rateCrossSolutionsCached(applyMoves(userOrientation, extraRotation), index)
    .map(solution => {
      const setupRotations = [...setupMoves, ...(solution.yRotation ? [solution.yRotation] : [])];
      const shownMoves = cube3x3.combine([...cube3x3.simplifyRotations(setupRotations), ...solution.cross]);
      return {
        solution,
        shownMoves,
        continuationDisturbance: continuationDisturbance(solution),
        isUserCross: matchesUserCross(solution.yRotation, shownMoves),
      };
    });
  if (crosses.length === 0) return null;

  const pool = crosses.toSorted((a, b) => a.solution.totalScore - b.solution.totalScore).slice(0, POOL_SIZE);
  const fewestMoves = lowest(crosses, (a, b) =>
    a.solution.cross.length - b.solution.cross.length || a.solution.totalScore - b.solution.totalScore);
  const picks = groupPicks([
    ['fastest', pool[0]],
    ['fewestMoves', fewestMoves],
    ['easiestContinuation', lowest(pool, (a, b) => easeScore(a) - easeScore(b))],
  ]);
  const others = pool.filter(cross => !picks.some(pick => pick.cross === cross));
  const userScores = scoreUserCross(crossLine, userLine, userLine.slice(userRotations.length), index);
  const otherCrosses = crosses.filter(cross => !cross.isUserCross);
  const feedback = buildCrossFeedback(userScores, crosses, otherCrosses);

  const redundancy = reviewCrossRedundancy(userLine, userRotations.length);
  // redundant moves don't change the grade here, because they already count as moves over optimal.
  return { ...feedback, notes: [...feedback.notes, ...redundancy.notes], redundancy, picks, others };
}
