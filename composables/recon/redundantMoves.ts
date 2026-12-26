import { cube3x3 } from '../../utils/parser/cube3x3';
import type { Layer3x3, Move3x3 } from '../../utils/parser/cube3x3';
import type { Amount, Axis } from '../../utils/parser';
import type { FeedbackCategory } from '../../utils/sharedConstants';
import type { FeedbackNote } from '../../components/recon/FeedbackNotes';

export const MAX_ORDINARY_REDUNDANT_MOVES = 4;

type RedundancyCategory = 'combine' | 'cancel' | 'exception';

interface AxisMove {
  index: number;
  move: Move3x3;
  layer: Layer3x3;
  turns: number;
}

interface Redundancy {
  category: RedundancyCategory;
  layer: Layer3x3;
  totalTurns: number;
  key: string;
}

function splitAxisRuns(moves: readonly Move3x3[]): AxisMove[][] {
  const runs: AxisMove[][] = [];
  let currentAxis: Axis | null = null;

  moves.forEach((move, index) => {
    const { axis } = cube3x3.geometry(move);
    if (axis !== currentAxis) runs.push([]);
    currentAxis = axis;
    runs[runs.length - 1].push({ index, move, layer: cube3x3.layer(move), turns: cube3x3.turns(move) });
  });

  return runs;
}

const isOppositeFace = (a: Move3x3, b: Move3x3): boolean => {
  const layersA = cube3x3.geometry(a).layers;
  const layersB = cube3x3.geometry(b).layers;
  const isOuterFace = (layers: readonly number[]) => layers.length === 1 && layers[0] !== 0;
  return isOuterFace(layersA) && isOuterFace(layersB) && layersA[0] === -layersB[0];
};

const isSimultaneousOppositeTurn = (run: readonly AxisMove[]): boolean =>
  run.length === 3 &&
  run[0].layer === run[2].layer &&
  isOppositeFace(run[0].move, run[1].move) &&
  run.every(move => move.turns % 2 === 1);

function findRedundancies(moves: readonly Move3x3[]): Map<number, Redundancy> {
  const redundancyByIndex = new Map<number, Redundancy>();

  splitAxisRuns(moves).forEach((run, runIndex) => {
    const movesByLayer = new Map<Layer3x3, AxisMove[]>();
    run.forEach(move => movesByLayer.set(move.layer, [...(movesByLayer.get(move.layer) ?? []), move]));

    movesByLayer.forEach((sameLayerMoves, layer) => {
      if (sameLayerMoves.length < 2) return;
      const totalTurns = sameLayerMoves.reduce((sum, move) => sum + move.turns, 0) % 4;
      const category = totalTurns === 0 ? 'cancel' : isSimultaneousOppositeTurn(run) ? 'exception' : 'combine';
      sameLayerMoves.forEach(move => redundancyByIndex.set(move.index, { category, layer, totalTurns, key: `${runIndex}:${layer}` }));
    });
  });

  return redundancyByIndex;
}

export interface CleanedMove {
  move: Move3x3;
  lineIndexes: readonly number[];
}

interface Mistake {
  category: RedundancyCategory;
  lineIndexes: readonly number[];
}

interface CleanedLine {
  moves: CleanedMove[];
  mistakes: Mistake[];
}

function mergeRedundantMovesOnce(moves: readonly CleanedMove[]): { moves: CleanedMove[]; merged: Mistake[] } {
  const redundancyByIndex = findRedundancies(moves.map(({ move }) => move));
  const mergeable = [...redundancyByIndex].filter(([, { category }]) => category !== 'exception');
  const groups = Map.groupBy(mergeable, ([, { key }]) => key);
  const merged = [...groups.values()].map(group => ({
    category: group[0][1].category,
    lineIndexes: group.flatMap(([index]) => moves[index].lineIndexes),
  }));

  const mergedKeys = new Set<string>();
  const remaining = moves.flatMap((cleanedMove, index) => {
    const redundancy = redundancyByIndex.get(index);
    if (!redundancy || redundancy.category === 'exception') return [cleanedMove];
    if (redundancy.category === 'cancel' || mergedKeys.has(redundancy.key)) return [];
    mergedKeys.add(redundancy.key);
    const combinedAmount = (redundancy.totalTurns === 3 ? -1 : redundancy.totalTurns) as Amount;
    const lineIndexes = groups.get(redundancy.key)!.flatMap(([groupIndex]) => moves[groupIndex].lineIndexes);
    return [{ move: cube3x3.make(redundancy.layer, combinedAmount), lineIndexes }];
  });

  return { moves: remaining, merged };
}

export function cleanRedundantMoves(lineMoves: readonly Move3x3[]): CleanedLine {
  const mistakes: Mistake[] = [];
  let moves: CleanedMove[] = lineMoves.map((move, index) => ({ move, lineIndexes: [index] }));
  let pass = mergeRedundantMovesOnce(moves);
  while (pass.merged.length > 0) {
    mistakes.push(...pass.merged);
    moves = pass.moves;
    pass = mergeRedundantMovesOnce(moves);
  }
  return { moves, mistakes };
}

export interface MistakeCount {
  groups: number;
  moves: number;
}

export interface RedundancyReview {
  moves: readonly Move3x3[];
  notes: FeedbackNote[];
  mistakeCount: MistakeCount;
}

function summarizeMistakes(mistakes: readonly Mistake[], category: RedundancyCategory) {
  const matches = mistakes.filter(mistake => mistake.category === category);
  return {
    count: matches.length,
    moveIndexes: [...new Set(matches.flatMap(({ lineIndexes }) => lineIndexes))],
  };
}

const mistakeNoteCategory = (count: number): FeedbackCategory => count > 1 ? 'bad' : 'okay';

export function reviewRedundantMoves(moves: readonly Move3x3[]): RedundancyReview {
  const { mistakes } = cleanRedundantMoves(moves);
  const combined = summarizeMistakes(mistakes, 'combine');
  const canceled = summarizeMistakes(mistakes, 'cancel');

  const redundantMoveIndexes = [...new Set([...combined.moveIndexes, ...canceled.moveIndexes])];
  const mistakeCount: MistakeCount = { groups: mistakes.length, moves: redundantMoveIndexes.length };
  if (mistakeCount.moves > MAX_ORDINARY_REDUNDANT_MOVES) {
    const excessiveNote: FeedbackNote = { category: 'bad', text: 'What happened?', moveIndexes: redundantMoveIndexes };
    return { moves, notes: [excessiveNote], mistakeCount };
  }

  const notes: FeedbackNote[] = [];
  if (combined.count > 0) {
    notes.push({
      category: mistakeNoteCategory(combined.count),
      text: 'Moves could have been combined',
      moveIndexes: combined.moveIndexes,
    });
  }
  if (canceled.count > 0) {
    notes.push({
      category: mistakeNoteCategory(canceled.count),
      text: 'Moves could have been canceled',
      moveIndexes: canceled.moveIndexes,
    });
  }

  return { moves, notes, mistakeCount };
}

export const removeRedundantMoves = (moves: readonly Move3x3[]): Move3x3[] =>
  cleanRedundantMoves(moves).moves.map(({ move }) => move);
