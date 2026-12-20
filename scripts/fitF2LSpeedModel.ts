import * as fs from 'fs';
import * as path from 'path';
import AlgSpeedEstimator from '../composables/recon/AlgSpeedEstimator';
import { buildF2LSpeedFeatures, F2L_SPEED_FEATURES, type F2LSpeedFeatureValues, type F2LSpeedModel } from '../composables/recon/F2LSpeedEstimator';
import { approximateFingertricks, loadFingertrickTable } from '../composables/recon/fingertrickApproximator';
import { estimateLLSeconds } from '../composables/recon/LLEstimator';
import { FINGERTRICK_CATEGORICAL_CSV, FINGERTRICK_CONTACTS_JSON } from '../utils/fingertrickTable';
import { cube3x3 } from '../utils/parser/cube3x3';
import { choleskySolve } from './choleskySolve';
import { readCsvRecords } from './csvRecords';

const ROOT = path.resolve(__dirname, '..');
const DATASET_PATH = path.join(ROOT, 'utils/reconz_data/f2l_step_times.csv');
const WEIGHTS_PATH = path.join(ROOT, 'utils/f2lSpeedWeights.json');

const FOLD_COUNT = 10;
const SOLVER_PENALTY = 1;
const FEATURE_PENALTY = 0.01;
const CATEGORY_PENALTY = 30;
const WEIGHT_DECIMALS = 6;

const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => Array.from(a).reduce((sum, value, index) => sum + value * b[index], 0);

const table = loadFingertrickTable(FINGERTRICK_CATEGORICAL_CSV, FINGERTRICK_CONTACTS_JSON);
const algSpeedEstimator = new AlgSpeedEstimator();

const rows = readCsvRecords(DATASET_PATH).map(record => {
  const { moves } = cube3x3.parse(record.alg);
  const fingertricks = approximateFingertricks(moves, table);
  const llEstimate = estimateLLSeconds(moves);
  if ('error' in fingertricks || 'error' in llEstimate) throw new Error(`No fingertricks found for ${record.alg}`);
  const featureValues = buildF2LSpeedFeatures(moves, fingertricks);
  return {
    solveId: record.solve_id,
    solver: record.solver,
    pairsLeft: record.pairs_left,
    durationS: Number(record.duration_s),
    features: F2L_SPEED_FEATURES.map(feature => featureValues[feature]),
    categoryCounts: fingertricks.counts,
    llSeconds: llEstimate.seconds,
    algScore: algSpeedEstimator.calcScore(moves),
  };
});

const durations = rows.map(row => row.durationS);
const solvers = [...new Set(rows.map(row => row.solver))];
const pairsLeftValues = [...new Set(rows.map(row => row.pairsLeft))];
const solveIds = [...new Set(rows.map(row => row.solveId))];
const foldOfSolve = new Map(solveIds.map((solveId, index) => [solveId, index % FOLD_COUNT]));
const categories = [...new Set(rows.flatMap(row => Object.keys(row.categoryCounts)))].filter(category => !category.includes('-regrip')).sort();

type Candidate = { name: string; inputs: number[][]; penalties: number[] };

const contextInputs = rows.map(row => [
  1,
  ...solvers.map(solver => row.solver === solver ? 1 : 0),
  ...pairsLeftValues.map(pairsLeft => row.pairsLeft === pairsLeft ? 1 : 0),
]);
const contextPenalties = [0, ...solvers.map(() => SOLVER_PENALTY), ...pairsLeftValues.map(() => FEATURE_PENALTY)];

const buildCandidate = (name: string, algInputs: number[][], algPenalties: number[]): Candidate => ({
  name,
  inputs: contextInputs.map((context, index) => [...context, ...algInputs[index]]),
  penalties: [...contextPenalties, ...algPenalties],
});

const algInputs = rows.map(row => [...row.features, ...categories.map(category => row.categoryCounts[category] ?? 0)]);
const f2lEstimator = buildCandidate('F2LSpeedEstimator', algInputs, [
  ...F2L_SPEED_FEATURES.map(() => FEATURE_PENALTY),
  ...categories.map(() => CATEGORY_PENALTY),
]);
const algScoreBaseline = buildCandidate('AlgSpeedEstimator, scaled to seconds', rows.map(row => [row.algScore]), [FEATURE_PENALTY]);
const llBaseline = buildCandidate('LLEstimator, scaled to F2L', rows.map(row => [row.llSeconds]), [FEATURE_PENALTY]);

function fitCandidate({ inputs, penalties }: Candidate, training: readonly number[]): Float64Array {
  const size = penalties.length;
  const gram = new Float64Array(size * size);
  const rhs = new Float64Array(size);
  penalties.forEach((penalty, column) => { gram[column * size + column] = penalty; });
  for (const index of training) {
    const nonzeroColumns = [...inputs[index].keys()].filter(column => inputs[index][column] !== 0);
    for (const first of nonzeroColumns) {
      rhs[first] += inputs[index][first] * durations[index];
      for (const second of nonzeroColumns) gram[first * size + second] += inputs[index][first] * inputs[index][second];
    }
  }
  return choleskySolve(gram, rhs, size);
}

function heldOutError(candidate: Candidate): number {
  const errors = Array.from({ length: FOLD_COUNT }, (_, fold) => {
    const isHeldOut = (index: number) => foldOfSolve.get(rows[index].solveId) === fold;
    const coefficients = fitCandidate(candidate, [...rows.keys()].filter(index => !isHeldOut(index)));
    return [...rows.keys()].filter(isHeldOut).map(index => Math.abs(dot(coefficients, candidate.inputs[index]) - durations[index]));
  });
  return mean(errors.flat());
}

console.log(`${rows.length} steps, ${solveIds.length} solves, ${solvers.length} solvers.`);
console.log('Each step is predicted without its solve in the fit. Every model also knows the solver and the number of pairs left.\n\nMean error');
const [algScoreError, , f2lError] = [algScoreBaseline, llBaseline, f2lEstimator].map(candidate => {
  const error = heldOutError(candidate);
  console.log(`${candidate.name.padEnd(38)}  ${error.toFixed(4)} s`);
  return error;
});

const algWeights = [...fitCandidate(f2lEstimator, [...rows.keys()])].slice(contextPenalties.length).map(weight => Number(weight.toFixed(WEIGHT_DECIMALS)));
const intercept = Number((mean(durations) - mean(algInputs.map(inputs => dot(inputs, algWeights)))).toFixed(WEIGHT_DECIMALS));
const model: F2LSpeedModel = {
  intercept,
  weights: Object.fromEntries(F2L_SPEED_FEATURES.map((feature, index) => [feature, algWeights[index]])) as F2LSpeedFeatureValues,
  categoryWeights: Object.fromEntries(categories.map((category, index) => [category, algWeights[F2L_SPEED_FEATURES.length + index]])),
};

console.log(`\nWeights in seconds\n  ${intercept.toFixed(3).padStart(7)}  intercept`);
for (const feature of F2L_SPEED_FEATURES) console.log(`  ${model.weights[feature].toFixed(3).padStart(7)}  ${feature}`);

if (f2lError >= algScoreError) {
  console.log('\nF2LSpeedEstimator does not beat AlgSpeedEstimator. Nothing written.');
  process.exit(1);
}
fs.writeFileSync(WEIGHTS_PATH, JSON.stringify(model, null, 2) + '\n');
console.log(`\nWrote ${path.relative(ROOT, WEIGHTS_PATH)}.`);
