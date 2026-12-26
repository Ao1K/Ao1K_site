import * as fs from 'fs';
import * as path from 'path';
import AlgSpeedEstimator from '../composables/recon/AlgSpeedEstimator';
import { buildAlgFeatures, choiceProbabilities, PAIR_CHOICE_FEATURES, POSITION_FEATURES, PREVIOUS_STEP_FEATURES, type PairChoiceFeatureValues, type PairChoiceWeights, type PositionFeatureValues, type PreviousStepFeatureValues } from '../composables/recon/f2lPairChoice';
import { cube3x3 } from '../utils/parser/cube3x3';
import { choleskySolve } from './choleskySolve';
import { readCsvRecords } from './csvRecords';

const ROOT = path.resolve(__dirname, '..');
const DATASET_PATH = path.join(ROOT, 'utils/reconz_data/f2l_pair_choices.csv');
const WEIGHTS_PATH = path.join(ROOT, 'utils/f2lPairChoiceWeights.json');

const PENALTY = 3;
const FOLD_COUNT = 10;
const BOOTSTRAP_COUNT = 40;
const MAX_NEWTON_STEPS = 25;
const CONVERGED_STEP = 1e-6;
const CONFIDENT_PROBABILITY = 0.8;
const WEIGHT_DECIMALS = 6;

type Choice = {
  solveId: string;
  solver: string;
  options: number[][];
  freePairs: boolean[];
  freePairsLost: boolean[];
  algScores: number[];
  chosenIndex: number;
};

const size = PAIR_CHOICE_FEATURES.length;
const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const standardDeviation = (values: readonly number[]) => {
  const average = mean(values);
  return Math.sqrt(mean(values.map(value => (value - average) ** 2)));
};

const algSpeedEstimator = new AlgSpeedEstimator();
const records = readCsvRecords(DATASET_PATH);
const algsOf = new Map([...new Set(records.map(record => record.alg))].map(alg => {
  const { moves } = cube3x3.parse(alg);
  const features = buildAlgFeatures(moves);
  if (!features) throw new Error(`No fingertricks found for ${alg}`);
  return [alg, { features, algScore: algSpeedEstimator.calcScore(moves) }];
}));

const rawChoices: Choice[] = [...Map.groupBy(records, record => `${record.solve_id} ${record.stage}`).values()].map(pairs => {
  const chosenIndex = pairs.findIndex(pair => pair.chosen === '1');
  const freePairs = pairs.map(pair => pair.free_pair === '1');
  return {
    solveId: pairs[0].solve_id,
    solver: pairs[0].solver,
    options: pairs.map(pair => {
      const recordedFeatures = Object.fromEntries([...POSITION_FEATURES, ...PREVIOUS_STEP_FEATURES].map(feature =>
        [feature, Number(pair[feature])])) as PositionFeatureValues & PreviousStepFeatureValues;
      const values: PairChoiceFeatureValues = { ...algsOf.get(pair.alg)!.features, ...recordedFeatures };
      return PAIR_CHOICE_FEATURES.map(feature => values[feature]);
    }),
    freePairs,
    freePairsLost: pairs.map(pair => pair.free_pair_lost === '1' && !freePairs[chosenIndex]),
    algScores: pairs.map(pair => algsOf.get(pair.alg)!.algScore),
    chosenIndex,
  };
});

const allOptions = rawChoices.flatMap(choice => choice.options);
const scales = PAIR_CHOICE_FEATURES.map((_, column) => standardDeviation(allOptions.map(option => option[column])) || 1);
const choices = rawChoices.map(choice => ({
  ...choice,
  options: choice.options.map(option => option.map((value, column) => value / scales[column])),
}));

const preferencesOf = (choice: Choice, weights: ArrayLike<number>) =>
  choice.options.map(option => option.reduce((sum, value, column) => sum + value * weights[column], 0));

function fitWeights(training: readonly Choice[], repeats: readonly number[] = training.map(() => 1)): Float64Array {
  const weights = new Float64Array(size);
  for (let step = 0; step < MAX_NEWTON_STEPS; step++) {
    const gradient = weights.map(weight => -PENALTY * weight);
    const curvature = new Float64Array(size * size);
    for (let column = 0; column < size; column++) curvature[column * size + column] = PENALTY;
    training.forEach((choice, choiceIndex) => {
      const repeat = repeats[choiceIndex];
      if (repeat === 0) return;
      const probabilities = choiceProbabilities(preferencesOf(choice, weights));
      const expected = new Float64Array(size);
      choice.options.forEach((option, optionIndex) => {
        for (let column = 0; column < size; column++) expected[column] += probabilities[optionIndex] * option[column];
      });
      choice.options.forEach((option, optionIndex) => {
        const deviations = option.map((value, column) => value - expected[column]);
        for (let row = 0; row < size; row++) {
          if (optionIndex === choice.chosenIndex) gradient[row] += repeat * deviations[row];
          const scaled = repeat * probabilities[optionIndex] * deviations[row];
          for (let column = 0; column < size; column++) curvature[row * size + column] += scaled * deviations[column];
        }
      });
    });
    const change = choleskySolve(curvature, gradient, size);
    for (let column = 0; column < size; column++) weights[column] += change[column];
    if (Math.max(...change.map(Math.abs)) < CONVERGED_STEP) return weights;
  }
  throw new Error(`Weights did not converge in ${MAX_NEWTON_STEPS} steps`);
}

function createRandom(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function bootstrapErrors(): number[] {
  const random = createRandom(1);
  const solveIds = [...new Set(choices.map(choice => choice.solveId))];
  const fits = Array.from({ length: BOOTSTRAP_COUNT }, () => {
    const repeatsOfSolve = new Map<string, number>();
    for (let draw = 0; draw < solveIds.length; draw++) {
      const solveId = solveIds[Math.floor(random() * solveIds.length)];
      repeatsOfSolve.set(solveId, (repeatsOfSolve.get(solveId) ?? 0) + 1);
    }
    return fitWeights(choices, choices.map(choice => repeatsOfSolve.get(choice.solveId) ?? 0));
  });
  return PAIR_CHOICE_FEATURES.map((_, column) => standardDeviation(fits.map(fit => fit[column])));
}

const solvers = [...new Set(choices.map(choice => choice.solver))];
const foldOfSolver = new Map(solvers.map((solver, index) => [solver, index % FOLD_COUNT]));
const predictions = Array.from({ length: FOLD_COUNT }, (_, fold) => {
  const weights = fitWeights(choices.filter(choice => foldOfSolver.get(choice.solver) !== fold));
  return choices.filter(choice => foldOfSolver.get(choice.solver) === fold).map(choice => {
    const probabilities = choiceProbabilities(preferencesOf(choice, weights));
    const topProbability = Math.max(...probabilities);
    const topIndex = probabilities.indexOf(topProbability);
    const lostFreePairProbabilities = probabilities.filter((_, optionIndex) => choice.freePairsLost[optionIndex]);
    const isAgreed = topIndex === choice.chosenIndex;
    return {
      topProbability,
      isAgreed,
      isFreePairSwap: !isAgreed && choice.freePairs[topIndex] && choice.freePairs[choice.chosenIndex],
      lostFreePairProbability: lostFreePairProbabilities.length > 0 ? Math.max(...lostFreePairProbabilities) : null,
    };
  });
}).flat();

const formatShare = (matches: readonly boolean[]) => `${(100 * matches.filter(Boolean).length / matches.length).toFixed(1)}%`;
const confident = predictions.filter(({ topProbability }) => topProbability >= CONFIDENT_PROBABILITY);
const fastestMatches = choices.map(({ algScores, chosenIndex }) => algScores.indexOf(Math.min(...algScores)) === chosenIndex);
const isLikelySolverMistake = ({ isAgreed, isFreePairSwap, topProbability }: (typeof predictions)[number]) =>
  !isAgreed && !isFreePairSwap && topProbability >= CONFIDENT_PROBABILITY;
const otherMisses = predictions.map(prediction => !prediction.isAgreed && !isLikelySolverMistake(prediction));
const lostFreePairs = predictions.filter(({ lostFreePairProbability }) => lostFreePairProbability !== null);
const confidentLostFreePairs = lostFreePairs.filter(({ lostFreePairProbability }) => lostFreePairProbability! >= CONFIDENT_PROBABILITY);

console.log(`${choices.length} choices, ${new Set(choices.map(choice => choice.solveId)).size} solves, ${solvers.length} solvers.`);
console.log('Each solver is predicted without their own solves in the fit. Solvers make mistakes, so agreement does not measure how good a suggestion is.\n');
console.log(`Agreement with solvers             ${formatShare(predictions.map(({ isAgreed }) => isAgreed))}`);
console.log(`Agreement at ${100 * CONFIDENT_PROBABILITY}% or more confidence   ${formatShare(confident.map(({ isAgreed }) => isAgreed))} of ${confident.length} choices`);
console.log(`Agreement when picking the fastest ${formatShare(fastestMatches)}`);

console.log(`\nMisses where the model was ${100 * CONFIDENT_PROBABILITY}% or more sure count as likely solver mistakes, unless both pairs were free.`);
console.log(`Likely solver mistakes             ${formatShare(predictions.map(isLikelySolverMistake))}`);
console.log(`Other misses                       ${formatShare(otherMisses)}`);
console.log(`  of which between two free pairs  ${formatShare(predictions.map(({ isFreePairSwap }) => isFreePairSwap))}`);
console.log(`\nChoices where the solver lost a free pair by solving a pair that wasn't free: ${lostFreePairs.length}`);
console.log(`  model ${100 * CONFIDENT_PROBABILITY}% or more sure of the lost free pair: ${confidentLostFreePairs.length}, counted as likely solver mistakes: ${confidentLostFreePairs.filter(isLikelySolverMistake).length}`);
console.log(`  model less sure of it: ${lostFreePairs.length - confidentLostFreePairs.length}`);

const fittedWeights = fitWeights(choices);
const errors = bootstrapErrors();
const formatWeight = (weight: number) => weight.toFixed(3).padStart(7);
console.log('\nWeights (log odds per unit)');
PAIR_CHOICE_FEATURES.forEach((feature, column) => {
  console.log(`  ${formatWeight(fittedWeights[column] / scales[column])} ± ${(errors[column] / scales[column]).toFixed(3)}  ${feature}`);
});

const weights = Object.fromEntries(PAIR_CHOICE_FEATURES.map((feature, column) =>
  [feature, Number((fittedWeights[column] / scales[column]).toFixed(WEIGHT_DECIMALS))])) as PairChoiceWeights;
fs.writeFileSync(WEIGHTS_PATH, JSON.stringify(weights, null, 2) + '\n');
console.log(`\nWrote ${path.relative(ROOT, WEIGHTS_PATH)}.`);
