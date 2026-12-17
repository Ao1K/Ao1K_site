import * as fs from 'fs';
import * as path from 'path';
import AlgSpeedEstimator from '../composables/recon/AlgSpeedEstimator';
import { approximateFingertricks, loadFingertrickTable, parseCsv } from '../composables/recon/fingertrickApproximator';
import { buildLLFeatures, LL_FEATURES, splitAuf, type LLFeatureValues, type LLSpeedModel } from '../composables/recon/LLEstimator';
import { cube3x3, type Move3x3 } from '../utils/parser/cube3x3';

const ROOT = path.resolve(__dirname, '..');
const DATASET_PATH = path.join(ROOT, 'utils/reconz_data/ll_step_times.csv');
const CATEGORICAL_CSV_PATH = path.join(ROOT, 'utils/fingertrickCategorical.csv');
const CONTACTS_JSON_PATH = path.join(ROOT, 'utils/fingertrickContacts.json');
const WEIGHTS_PATH = path.join(ROOT, 'utils/llSpeedWeights.json');
const TABLE_MODULE_PATH = path.join(ROOT, 'utils/fingertrickTable.ts');

const PENALTY_GRID = [10, 30, 100, 300, 1000];
const ALG_FOLD_COUNT = 10;
const PENALTY_FOLD_COUNT = 5;
const LISTED_CATEGORY_COUNT = 12;
const LISTED_ERROR_COUNT = 15;
const WEIGHT_DECIMALS = 6;

type LLRow = {
  solveId: string;
  solver: string;
  label: string;
  alg: string;
  moves: Move3x3[];
  algKey: string;
  algIndex: number;
  durationS: number;
};

type Candidate = { name: string; inputs: number[][]; penalizedFrom: number };

const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

function readRows(): LLRow[] {
  const [header, ...records] = parseCsv(fs.readFileSync(DATASET_PATH, 'utf8'));
  const cellOf = (record: string[], name: string) => {
    const index = header.indexOf(name);
    if (index < 0) throw new Error(`${DATASET_PATH} has no "${name}" column`);
    return record[index] ?? '';
  };
  const rows = records.filter(record => record.length > 1).map(record => {
    const alg = cellOf(record, 'alg');
    const moves = cube3x3.parse(alg).moves;
    const body = cube3x3.normalize(splitAuf(moves).body);
    const mirroredBody = cube3x3.normalize(cube3x3.mirror(body, 'M'));
    const [algKey] = [cube3x3.format(body), cube3x3.format(mirroredBody)].sort();
    return {
      solveId: cellOf(record, 'solve_id'),
      solver: cellOf(record, 'solver'),
      label: cellOf(record, 'label'),
      alg,
      moves,
      algKey,
      durationS: Number(cellOf(record, 'duration_s')),
    };
  });
  const algKeys = [...new Set(rows.map(row => row.algKey))].sort();
  const indexOfAlg = new Map(algKeys.map((algKey, index) => [algKey, index]));
  return rows.map(row => ({ ...row, algIndex: indexOfAlg.get(row.algKey)! }));
}

function choleskySolve(matrix: Float64Array, rhs: Float64Array, size: number): Float64Array {
  const lower = new Float64Array(size * size);
  for (let row = 0; row < size; row++) {
    for (let column = 0; column <= row; column++) {
      let sum = matrix[row * size + column];
      for (let k = 0; k < column; k++) sum -= lower[row * size + k] * lower[column * size + k];
      if (row !== column) {
        lower[row * size + column] = sum / lower[column * size + column];
        continue;
      }
      if (sum <= 0) throw new Error(`Normal equations are not positive definite at column ${row}`);
      lower[row * size + row] = Math.sqrt(sum);
    }
  }
  const forward = new Float64Array(size);
  for (let row = 0; row < size; row++) {
    let sum = rhs[row];
    for (let k = 0; k < row; k++) sum -= lower[row * size + k] * forward[k];
    forward[row] = sum / lower[row * size + row];
  }
  const solution = new Float64Array(size);
  for (let row = size - 1; row >= 0; row--) {
    let sum = forward[row];
    for (let k = row + 1; k < size; k++) sum -= lower[k * size + row] * solution[k];
    solution[row] = sum / lower[row * size + row];
  }
  return solution;
}

const rows = readRows();
const durations = rows.map(row => row.durationS);
const rowIndices = [...rows.keys()];

function predict(coefficients: Float64Array, inputs: readonly number[]) {
  return inputs.reduce((sum, value, column) => sum + value * coefficients[column + 1], coefficients[0]);
}

function buildSystem(candidate: Candidate, training: readonly number[]) {
  const size = candidate.inputs[0].length + 1;
  const gram = new Float64Array(size * size);
  const rhs = new Float64Array(size);
  for (const index of training) {
    const nonzero = [1, ...candidate.inputs[index]].flatMap((value, column) => value === 0 ? [] : [{ column, value }]);
    for (const first of nonzero) {
      rhs[first.column] += first.value * durations[index];
      for (const second of nonzero) gram[first.column * size + second.column] += first.value * second.value;
    }
  }
  return { gram, rhs, size };
}

function solveWithPenalty({ gram, rhs, size }: ReturnType<typeof buildSystem>, penalizedFrom: number, penalty: number) {
  const penalized = gram.slice();
  for (let column = penalizedFrom + 1; column < size; column++) penalized[column * size + column] += penalty;
  return choleskySolve(penalized, rhs, size);
}

function choosePenalty(candidate: Candidate, training: readonly number[]) {
  const hasPenalizedInputs = candidate.penalizedFrom < candidate.inputs[0].length;
  if (!hasPenalizedInputs) return 0;
  const errorSums = PENALTY_GRID.map(() => 0);
  for (let fold = 0; fold < PENALTY_FOLD_COUNT; fold++) {
    const isHeldOut = (index: number) => Math.floor(rows[index].algIndex / ALG_FOLD_COUNT) % PENALTY_FOLD_COUNT === fold;
    const system = buildSystem(candidate, training.filter(index => !isHeldOut(index)));
    PENALTY_GRID.forEach((penalty, penaltyIndex) => {
      const coefficients = solveWithPenalty(system, candidate.penalizedFrom, penalty);
      for (const index of training.filter(isHeldOut)) {
        errorSums[penaltyIndex] += Math.abs(predict(coefficients, candidate.inputs[index]) - durations[index]);
      }
    });
  }
  return PENALTY_GRID[errorSums.indexOf(Math.min(...errorSums))];
}

function fitCandidate(candidate: Candidate, training: readonly number[]) {
  const penalty = choosePenalty(candidate, training);
  return { penalty, coefficients: solveWithPenalty(buildSystem(candidate, training), candidate.penalizedFrom, penalty) };
}

function predictHeldOut(candidate: Candidate): number[] {
  const foldOf = (index: number) => rows[index].algIndex % ALG_FOLD_COUNT;
  const predictions = new Array<number>(rows.length);
  for (const block of Map.groupBy(rowIndices, index => `${foldOf(index)} ${rows[index].solver}`).values()) {
    const training = rowIndices.filter(index => rows[index].solver !== rows[block[0]].solver && foldOf(index) !== foldOf(block[0]));
    const { coefficients } = fitCandidate(candidate, training);
    for (const index of block) predictions[index] = predict(coefficients, candidate.inputs[index]);
  }
  return predictions;
}

const categoricalCsv = fs.readFileSync(CATEGORICAL_CSV_PATH, 'utf8');
const contactsJson = fs.readFileSync(CONTACTS_JSON_PATH, 'utf8');
const table = loadFingertrickTable(categoricalCsv, contactsJson);
const pathOfAlg = new Map([...new Set(rows.map(row => row.alg))].map(alg => {
  const fingertrickPath = approximateFingertricks(cube3x3.parse(alg).moves, table);
  if ('error' in fingertrickPath) throw new Error(`${alg}: ${fingertrickPath.error}`);
  return [alg, fingertrickPath];
}));
const categories = [...new Set([...pathOfAlg.values()].flatMap(fingertrickPath => Object.keys(fingertrickPath.counts)))]
  .filter(category => !category.includes('-regrip'))
  .sort();

const algSpeedEstimator = new AlgSpeedEstimator();
const featureInputs = rows.map(row => {
  const values = buildLLFeatures(row.moves, pathOfAlg.get(row.alg)!);
  return LL_FEATURES.map(feature => values[feature]);
});
const categoryInputs = rows.map(row => categories.map(category => pathOfAlg.get(row.alg)!.counts[category] ?? 0));
const unpenalized = (name: string, inputs: number[][]): Candidate => ({ name, inputs, penalizedFrom: inputs[0].length });

const averageOnly = unpenalized('Average duration only', rows.map(() => []));
const oldEstimator = unpenalized('AlgSpeedEstimator, scaled to seconds', rows.map(row => [algSpeedEstimator.calcScore(row.moves)]));
const llEstimator: Candidate = {
  name: 'LLEstimator',
  inputs: rows.map((_, index) => [...featureInputs[index], ...categoryInputs[index]]),
  penalizedFrom: LL_FEATURES.length,
};
const candidates: Candidate[] = [
  averageOnly,
  oldEstimator,
  unpenalized('Turn count only', rows.map(row => [cube3x3.count(row.moves, 'stm')])),
  unpenalized('LLEstimator without categories', featureInputs),
  llEstimator,
];

const solverCount = new Set(rows.map(row => row.solver)).size;
const algCount = new Set(rows.map(row => row.algKey)).size;
console.log(`${rows.length} steps, ${algCount} algs, ${solverCount} solvers, ${categories.length} fingertrick categories.`);
console.log('Each step is predicted without its alg or its solver in the fit.\n\nMean error');

const results = new Map(candidates.map(candidate => {
  const predictions = predictHeldOut(candidate);
  const errors = predictions.map((prediction, index) => Math.abs(prediction - durations[index]));
  return [candidate, { predictions, errors, meanError: mean(errors) }];
}));

for (const [candidate, { meanError }] of results) console.log(`${candidate.name.padEnd(38)}  ${meanError.toFixed(4)} s`);

const oldResult = results.get(oldEstimator)!;
const llResult = results.get(llEstimator)!;
function printErrorsBy(title: string, groupOf: (row: LLRow) => string) {
  console.log(`\nMean error by ${title} (steps, AlgSpeedEstimator, LLEstimator)`);
  const groups = [...Map.groupBy(rowIndices, index => groupOf(rows[index]))].sort((a, b) => b[1].length - a[1].length);
  for (const [name, indices] of groups) {
    const [oldError, llError] = [oldResult, llResult].map(result => mean(indices.map(index => result.errors[index])).toFixed(3));
    console.log(`  ${(name || '(none)').padEnd(22)} ${String(indices.length).padStart(4)}  ${oldError}  ${llError}`);
  }
}
printErrorsBy('solver', row => row.solver);
printErrorsBy('label', row => row.label);

const { penalty, coefficients } = fitCandidate(llEstimator, rowIndices);
const [intercept, ...weights] = [...coefficients].map(weight => Number(weight.toFixed(WEIGHT_DECIMALS)));
const featureWeights = Object.fromEntries(LL_FEATURES.map((feature, index) => [feature, weights[index]])) as LLFeatureValues;
const categoryWeights = Object.fromEntries(categories.map((category, index) => [category, weights[LL_FEATURES.length + index]]));
const model: LLSpeedModel = { intercept, weights: featureWeights, categoryWeights };

const formatWeight = (weight: number) => weight.toFixed(3).padStart(7);
console.log(`\nCategory penalty ${penalty}\n\nWeights in seconds\n  ${formatWeight(intercept)}  intercept`);
for (const feature of LL_FEATURES) console.log(`  ${formatWeight(featureWeights[feature])}  ${feature}`);

const algsUsing = (category: string) => new Set(rows.filter(row => pathOfAlg.get(row.alg)!.counts[category]).map(row => row.algKey)).size;
const slowestFirst = [...categories].sort((a, b) => categoryWeights[b] - categoryWeights[a]);
const printCategories = (title: string, listed: string[]) => {
  console.log(`\n${title} (seconds added, category, algs using it)`);
  for (const category of listed) console.log(`  ${formatWeight(categoryWeights[category])}  ${category.padEnd(16)} ${algsUsing(category)}`);
};
printCategories('Slowest categories', slowestFirst.slice(0, LISTED_CATEGORY_COUNT));
printCategories('Fastest categories', slowestFirst.slice(-LISTED_CATEGORY_COUNT).reverse());

console.log(`\nLargest ${LISTED_ERROR_COUNT} LLEstimator errors (actual, predicted, solve, solver, alg)`);
const worstRows = [...rowIndices].sort((a, b) => llResult.errors[b] - llResult.errors[a]).slice(0, LISTED_ERROR_COUNT);
for (const index of worstRows) {
  const row = rows[index];
  console.log(`  ${row.durationS.toFixed(3)}  ${llResult.predictions[index].toFixed(3)}  ${row.solveId.padEnd(6)} ${row.solver.padEnd(20)} ${row.alg}`);
}

if (llResult.meanError >= oldResult.meanError) {
  console.log('\nLLEstimator does not beat AlgSpeedEstimator. Nothing written.');
  process.exit(1);
}
fs.writeFileSync(WEIGHTS_PATH, JSON.stringify(model, null, 2) + '\n');
fs.writeFileSync(TABLE_MODULE_PATH, [
  `export const FINGERTRICK_CATEGORICAL_CSV = ${JSON.stringify(categoricalCsv)};`,
  '',
  `export const FINGERTRICK_CONTACTS_JSON = ${JSON.stringify(contactsJson)};`,
  '',
].join('\n'));
console.log(`\nWrote ${path.relative(ROOT, WEIGHTS_PATH)} and ${path.relative(ROOT, TABLE_MODULE_PATH)}.`);
