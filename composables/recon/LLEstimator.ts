import { FINGERTRICK_CATEGORICAL_CSV, FINGERTRICK_CONTACTS_JSON } from '../../utils/fingertrickTable';
import llSpeedWeights from '../../utils/llSpeedWeights.json';
import { cube3x3, type Move3x3 } from '../../utils/parser/cube3x3';
import { approximateFingertricks, loadFingertrickTable, type FingertrickPath, type FingertrickTable, type HandGrips } from './fingertrickApproximator';

// moves like R3 have no feature of their own and are priced like R. Charging extra for them made the estimates worse.
export const LL_FEATURES = ['bodyTurns', 'halfTurns', 'rotations', 'startAuf', 'endAuf', 'distinctMoveTypes', 'regrips'] as const;

export type LLFeature = (typeof LL_FEATURES)[number];

export type LLFeatureValues = Record<LLFeature, number>;

export type LLSpeedModel = {
  intercept: number;
  weights: LLFeatureValues;
  categoryWeights: Record<string, number>;
};

export type LLEstimate = {
  seconds: number;
  features: { feature: LLFeature; value: number; seconds: number }[];
  steps: { category: string; grip: HandGrips; seconds: number }[];
};

const isUTurn = (move: Move3x3) => cube3x3.layer(move) === 'U';

export function splitAuf(moves: readonly Move3x3[]) {
  const isBodyMove = (move: Move3x3) => !isUTurn(move) && !cube3x3.isRotation(move);
  const firstBodyMove = moves.findIndex(isBodyMove);
  const bodyStart = firstBodyMove < 0 ? moves.length : firstBodyMove;
  const bodyEnd = Math.max(bodyStart, moves.findLastIndex(isBodyMove) + 1);
  return { start: moves.slice(0, bodyStart), body: moves.slice(bodyStart, bodyEnd), end: moves.slice(bodyEnd) };
}

export function buildLLFeatures(moves: readonly Move3x3[], path: FingertrickPath): LLFeatureValues {
  const { start, body, end } = splitAuf(moves);
  return {
    bodyTurns: cube3x3.count(body, 'stm'),
    halfTurns: moves.filter(move => !cube3x3.isRotation(move) && cube3x3.turns(move) === 2).length,
    rotations: moves.filter(move => cube3x3.isRotation(move)).length,
    startAuf: start.some(isUTurn) ? 1 : 0,
    endAuf: end.some(isUTurn) ? 1 : 0,
    distinctMoveTypes: new Set(moves.map(move => cube3x3.layer(move))).size,
    regrips: path.penalties.softRegrip + path.penalties.hardRegrip,
  };
}

const speedModel: LLSpeedModel = llSpeedWeights;
let table: FingertrickTable | null = null;

export function estimateLLSeconds(moves: readonly Move3x3[]): LLEstimate | { error: string } {
  table ??= loadFingertrickTable(FINGERTRICK_CATEGORICAL_CSV, FINGERTRICK_CONTACTS_JSON);
  const path = approximateFingertricks(moves, table);
  if ('error' in path) return { error: path.error };

  const values = buildLLFeatures(moves, path);
  const features = LL_FEATURES.map(feature => ({
    feature,
    value: values[feature],
    seconds: speedModel.weights[feature] * values[feature],
  }));
  const steps = path.steps.map(({ category, grip }) => ({
    category,
    grip,
    seconds: speedModel.categoryWeights[category] ?? 0,
  }));
  const seconds = [...features, ...steps].reduce((sum, part) => sum + part.seconds, speedModel.intercept);
  return { seconds, features, steps };
}
