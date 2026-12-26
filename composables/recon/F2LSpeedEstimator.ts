import { FINGERTRICK_CATEGORICAL_CSV, FINGERTRICK_CONTACTS_JSON } from '../../utils/fingertrickTable';
import f2lSpeedWeights from '../../utils/f2lSpeedWeights.json';
import { cube3x3, type Layer3x3, type Move3x3 } from '../../utils/parser/cube3x3';
import { approximateFingertricks, loadFingertrickTable, type FingertrickPath, type FingertrickTable } from './fingertrickApproximator';
import { buildLLFeatures, LL_FEATURES } from './LLEstimator';

export const F2L_SPEED_FEATURES = [...LL_FEATURES, 'usesLWithoutR', 'usesLAndR', 'fTurns', 'bTurns', 'dTurns', 'wideTurns'] as const;

export type F2LSpeedFeatureValues = Record<(typeof F2L_SPEED_FEATURES)[number], number>;

export type F2LSpeedModel = {
  intercept: number;
  weights: F2LSpeedFeatureValues;
  categoryWeights: Record<string, number>;
};

const WIDE_LAYERS: readonly Layer3x3[] = ['r', 'l', 'f', 'b', 'u', 'd'];

export function buildF2LSpeedFeatures(moves: readonly Move3x3[], path: FingertrickPath): F2LSpeedFeatureValues {
  const layers = moves.map(move => cube3x3.layer(move));
  const countTurns = (counted: readonly Layer3x3[]) => layers.filter(layer => counted.includes(layer)).length;
  const usesL = countTurns(['L', 'l']) > 0;
  const usesR = countTurns(['R', 'r']) > 0;
  return {
    ...buildLLFeatures(moves, path),
    usesLWithoutR: usesL && !usesR ? 1 : 0,
    usesLAndR: usesL && usesR ? 1 : 0,
    fTurns: countTurns(['F', 'f']),
    bTurns: countTurns(['B', 'b']),
    dTurns: countTurns(['D', 'd']),
    wideTurns: countTurns(WIDE_LAYERS),
  };
}

const speedModel: F2LSpeedModel = f2lSpeedWeights;
let table: FingertrickTable | null = null;
const secondsByAlg = new Map<string, number | null>();

export function estimateF2LSeconds(moves: readonly Move3x3[]): number | null {
  const alg = cube3x3.format(moves);
  const cached = secondsByAlg.get(alg);
  if (cached !== undefined) return cached;

  const seconds = computeF2LSeconds(moves);
  secondsByAlg.set(alg, seconds);
  return seconds;
}

function computeF2LSeconds(moves: readonly Move3x3[]): number | null {
  table ??= loadFingertrickTable(FINGERTRICK_CATEGORICAL_CSV, FINGERTRICK_CONTACTS_JSON);
  const path = approximateFingertricks(moves, table);
  if ('error' in path) return null;

  const values = buildF2LSpeedFeatures(moves, path);
  const featureSeconds = F2L_SPEED_FEATURES.map(feature => speedModel.weights[feature] * values[feature]);
  const stepSeconds = path.steps.map(({ category }) => speedModel.categoryWeights[category] ?? 0);
  return [...featureSeconds, ...stepSeconds].reduce((sum, seconds) => sum + seconds, speedModel.intercept);
}
