import type { LineIconDatum } from '../../components/recon/IconStack';
import type { ReviewFeedback } from '../../components/recon/FeedbackNotes';
import type { StepInfo } from './SimpleCubeInterpreter';
import { findCrossLine, hasCrossFeedback, reviewCross, type CrossLine, type CrossReview } from './crossReview';
import { reviewF2L, type F2LAttempt, type F2LReview } from './f2lReview';
import { reviewAlg, type AlgReview, type CubeStateReader } from './algReview';
import { isOneAUFAway, isLastLayerDone, reviewAUF, WRONG_AUF_NOTE, type AUFReview } from './aufReview';
import type { F2LScoreIndex } from './f2lPairLookup';
import { cube3x3, type Move3x3 } from '../../utils/parser/cube3x3';

export type LineReview =
  | { kind: 'cross'; value: CrossReview }
  | { kind: 'f2l'; value: F2LReview }
  | { kind: 'alg'; value: AlgReview }
  | { kind: 'auf'; value: AUFReview };

export interface SolveReview {
  lines: Map<number, LineReview>;
  takeaways: ReviewFeedback;
}

interface SolveLine {
  lineIndex: number;
  lineMoves: readonly Move3x3[];
  movesBefore: readonly Move3x3[];
  nextLineMoves: readonly Move3x3[] | null;
  isFinalLine: boolean;
  stepInfo: StepInfo | null;
  f2lAttempt: F2LAttempt;
}

interface SolveContext {
  crossLine: CrossLine | null;
  index: F2LScoreIndex | null;
  reader: CubeStateReader;
}

function pickLineReview(line: SolveLine, { crossLine, index, reader }: SolveContext): LineReview | null {
  const { lineIndex, lineMoves, movesBefore, nextLineMoves, isFinalLine, stepInfo, f2lAttempt } = line;

  if (isLastLayerDone(reader, movesBefore)) {
    return { kind: 'auf', value: reviewAUF([...movesBefore, ...lineMoves], lineMoves, isFinalLine, reader) };
  }

  const crossReview = index && crossLine?.lineIndex === lineIndex && reviewCross(crossLine, lineMoves, index);
  if (crossReview) return { kind: 'cross', value: crossReview };

  if (!stepInfo) return null;
  if (stepInfo.type === 'f2l') return { kind: 'f2l', value: reviewF2L(f2lAttempt, index) };

  if (isLastLayerAlgStep(stepInfo)) {
    return { kind: 'alg', value: reviewAlg({ movesBefore, lineMoves, nextLineMoves }, reader) };
  }

  return null;
}

function isLastLayerAlgStep(stepInfo: StepInfo): boolean {
  const isSolvingLastStep = stepInfo.type === 'solved' && stepInfo.step === 'solved' && stepInfo.nameType !== undefined;
  return stepInfo.type === 'last layer' || isSolvingLastStep;
}

export function hasReviewContent(
  scrambleMoves: readonly Move3x3[],
  solutionLines: readonly (readonly Move3x3[])[],
  lineIconData: readonly LineIconDatum[],
): boolean {
  if (hasCrossFeedback(scrambleMoves, solutionLines)) return true;

  return solutionLines.some((lineMoves, lineIndex) => {
    const stepInfo = lineIconData[lineIndex]?.compiledStepInfo;
    return lineMoves.length > 0 && !!stepInfo && (stepInfo.type === 'f2l' || isLastLayerAlgStep(stepInfo));
  });
}

function gatherF2LAttempt(
  lineIndex: number,
  scrambleMoves: readonly Move3x3[],
  solutionLines: readonly (readonly Move3x3[])[],
  lineIconData: readonly LineIconDatum[],
): F2LAttempt {
  const finishedNothing = (index: number) => {
    const stepInfo = lineIconData[index]?.compiledStepInfo;
    return solutionLines[index].length === 0 || !stepInfo || stepInfo.step === 'unknown';
  };
  const findStepStart = (finishingLineIndex: number) => {
    let stepStart = finishingLineIndex;
    while (stepStart > 0 && finishedNothing(stepStart - 1)) stepStart--;
    return stepStart;
  };
  const startLineIndex = findStepStart(lineIndex);

  const previousStepStart = startLineIndex > 0 ? findStepStart(startLineIndex - 1) : 0;
  const previousLineMoves = solutionLines.slice(previousStepStart, startLineIndex).flat();
  const firstTurnIndex = previousLineMoves.findIndex(move => !cube3x3.isRotation(move));
  const inspectionRotationCount = previousStepStart === 0 ? Math.max(firstTurnIndex, 0) : 0;

  return {
    startLineIndex,
    earlierMoveCount: solutionLines.slice(startLineIndex, lineIndex).flat().length,
    movesBefore: [...scrambleMoves, ...solutionLines.slice(0, startLineIndex).flat()],
    previousStepMoves: previousLineMoves.slice(inspectionRotationCount),
    moves: solutionLines.slice(startLineIndex, lineIndex + 1).flat(),
  };
}

function reviewLine(line: SolveLine, context: SolveContext): LineReview | null {
  const review = pickLineReview(line, context);
  if (!review || !line.isFinalLine || review.kind === 'auf') return review;

  if (isOneAUFAway(context.reader, [...line.movesBefore, ...line.lineMoves])) {
    review.value.notes.push(WRONG_AUF_NOTE);
    review.value.category = 'bad';
  }
  return review;
}

function reviewTakeaways(lineReviews: readonly LineReview[]): ReviewFeedback {
  return { category: null, notes: [] };
}

export function reviewSolve(
  scrambleMoves: readonly Move3x3[],
  solutionLines: readonly (readonly Move3x3[])[],
  lineIconData: readonly LineIconDatum[],
  index: F2LScoreIndex | null,
  reader: CubeStateReader,
): SolveReview {
  const context: SolveContext = { crossLine: findCrossLine(scrambleMoves, solutionLines), index, reader };
  const lines = new Map<number, LineReview>();

  solutionLines.forEach((lineMoves, lineIndex) => {
    if (lineMoves.length === 0) return;
    const nextLineMoves = solutionLines.slice(lineIndex + 1).find(moves => moves.length > 0) ?? null;
    const review = reviewLine({
      lineIndex,
      lineMoves,
      movesBefore: [...scrambleMoves, ...solutionLines.slice(0, lineIndex).flat()],
      nextLineMoves,
      isFinalLine: nextLineMoves === null,
      stepInfo: lineIconData[lineIndex]?.compiledStepInfo ?? null,
      f2lAttempt: gatherF2LAttempt(lineIndex, scrambleMoves, solutionLines, lineIconData),
    }, context);
    if (review) lines.set(lineIndex, review);
  });

  return { lines, takeaways: reviewTakeaways([...lines.values()]) };
}
