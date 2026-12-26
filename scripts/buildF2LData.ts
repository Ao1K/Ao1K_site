import * as fs from 'fs';
import * as path from 'path';
import { calcCrossColorsSolved, effectiveToActualColor, readHashStateFromFacelets } from '../composables/recon/cubeHashState';
import type { CompiledDoc } from '../composables/recon/ExactAlgSuggester';
import { buildPreviousStepFeatures, isFreePair, listPairOptions, pairKeyOf, readPairPlacements } from '../composables/recon/f2lPairChoice';
import { applyMoves, solvedFacelets, type Facelets } from '../composables/recon/faceletCube';
import { movesFromText } from '../composables/recon/parseMovesText';
import { SimpleCubeInterpreter } from '../composables/recon/SimpleCubeInterpreter';
import { cube3x3, type Move3x3 } from '../utils/parser/cube3x3';
import { readCsvRecords, writeCsvRecords, type CsvRecord } from './csvRecords';

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'utils/reconz_data');
const RAW_SOLVES_PATH = path.join(DATA_DIR, 'raw_reconz_data.csv');
const SESSION_SOLVES_PATH = path.join(DATA_DIR, 'reconz_3x3_filtered.csv');
const STEP_TIMES_PATH = path.join(DATA_DIR, 'f2l_step_times.csv');
const PAIR_CHOICES_PATH = path.join(DATA_DIR, 'f2l_pair_choices.csv');
const F2L_ALGS_PATH = path.join(ROOT, 'public/recon/compiled-f2l-algs.json');

const METHODS = ['CFOP', 'ZZ', 'ZB'];
const MAX_RESULT_S = 10;
const MAX_MOVES = 80;
// the slow outlier cutoff from reconz_3x3_filtered.csv, as a ratio to the solver's average time. The rule is in utils/reconz_data/README.md.
const SLOW_SOLVE_RATIO = 1.378;
const STAGES = [1, 2, 3, 4, 5, 6, 7, 8];
const MIN_STEP_S = 0.1;
const MAX_STEP_S = 4;

type PairStep = {
  stage: number;
  facelets: Facelets;
  faceletsAfter: Facelets;
  moves: Move3x3[];
  previousMoves: Move3x3[];
  unsolvedPairs: string[];
  solvedPair: string;
  durationS: number;
};

function selectSolves(solves: CsvRecord[]): CsvRecord[] {
  const eligible = solves.filter(solve =>
    solve.puzzle === '3x3'
    && METHODS.includes(solve.method)
    && Number(solve.result) > 0
    && Number(solve.result) < MAX_RESULT_S
    && Number(solve.movecount) <= MAX_MOVES
    && solve.stage1 !== '');
  const averageOfSolver = new Map([...Map.groupBy(eligible, solve => solve.solver)].map(([solver, solverSolves]) =>
    [solver, solverSolves.reduce((sum, solve) => sum + Number(solve.result), 0) / solverSolves.length]));
  const withoutSlowSolves = eligible.filter(solve => Number(solve.result) <= SLOW_SOLVE_RATIO * averageOfSolver.get(solve.solver)!);
  const attempts = Map.groupBy(withoutSlowSolves, solve => `${solve.solver} ${cube3x3.format(movesFromText(solve.scramble))}`);
  return [...attempts.values()].map(([firstReconstruction]) => firstReconstruction);
}

function readStageMoves(cell: string): Move3x3[] {
  const lines: string[] = cell.startsWith('[') ? JSON.parse(cell) : [cell];
  return movesFromText(lines.join('\n'));
}

function isDownCrossSolved(facelets: Facelets): boolean {
  const state = readHashStateFromFacelets(facelets);
  return !!state && calcCrossColorsSolved(state).includes(effectiveToActualColor(state.rotation, 'yellow'));
}

const listUnsolvedPairs = (facelets: Facelets) =>
  readPairPlacements(facelets).filter(pair => !pair.isSolved).map(pair => pairKeyOf(pair.pairColors));

function listPairSteps(solve: CsvRecord): PairStep[] {
  const steps: PairStep[] = [];
  let facelets = applyMoves(solvedFacelets(), [...movesFromText(solve.scramble), ...movesFromText(solve.inspection)]);
  let previousTime = Number(solve.inspection_time);
  let previousMoves: Move3x3[] = [];
  for (const stage of STAGES) {
    const moves = readStageMoves(solve[`stage${stage}`]);
    if (moves.length === 0) continue;
    const faceletsAfter = applyMoves(facelets, moves);
    const time = Number(solve[`stage${stage}_time`]);
    if (isDownCrossSolved(facelets) && isDownCrossSolved(faceletsAfter)) {
      const unsolvedPairs = listUnsolvedPairs(facelets);
      const unsolvedAfter = listUnsolvedPairs(faceletsAfter);
      const solvedPairs = unsolvedPairs.filter(pair => !unsolvedAfter.includes(pair));
      const brokePair = unsolvedAfter.some(pair => !unsolvedPairs.includes(pair));
      if (solvedPairs.length === 1 && !brokePair) {
        const durationS = (time - previousTime) / Number(solve.framerate);
        steps.push({ stage, facelets, faceletsAfter, moves, previousMoves, unsolvedPairs, solvedPair: solvedPairs[0], durationS });
      }
    }
    facelets = faceletsAfter;
    previousTime = time;
    previousMoves = moves;
  }
  return steps;
}

const interpreter = new SimpleCubeInterpreter();
interpreter.addAlgset('f2l', JSON.parse(fs.readFileSync(F2L_ALGS_PATH, 'utf8')).algorithms as CompiledDoc[]);
const index = interpreter.getF2LScoreIndex('right')!;

const stepTimes = readCsvRecords(SESSION_SOLVES_PATH).flatMap(solve => listPairSteps(solve)
  .filter(({ durationS }) => durationS > MIN_STEP_S && durationS < MAX_STEP_S)
  .map(({ moves, unsolvedPairs, durationS }) => ({
    solve_id: solve.id,
    solver: solve.solver,
    pairs_left: unsolvedPairs.length,
    alg: cube3x3.format(moves),
    duration_s: durationS.toFixed(4),
  })));
writeCsvRecords(STEP_TIMES_PATH, stepTimes);
console.log(`Wrote ${stepTimes.length} steps to ${path.relative(ROOT, STEP_TIMES_PATH)}.`);

const solves = selectSolves(readCsvRecords(RAW_SOLVES_PATH));
let choiceCount = 0;
let noAlgCount = 0;
const pairChoices = solves.flatMap(solve => listPairSteps(solve)
  .filter(({ unsolvedPairs }) => unsolvedPairs.length > 1)
  .flatMap(({ stage, facelets, faceletsAfter, previousMoves, unsolvedPairs, solvedPair }) => {
    const options = listPairOptions(facelets, index);
    if (!options.some(option => pairKeyOf(option.pairColors) === solvedPair)) {
      noAlgCount++;
      return [];
    }
    choiceCount++;
    const optionsAfter = listPairOptions(faceletsAfter, index);
    const placements = readPairPlacements(facelets);
    return options.map(option => {
      const pair = pairKeyOf(option.pairColors);
      const placement = placements.find(({ pairColors }) => pairKeyOf(pairColors) === pair)!;
      const previousStepFeatures = buildPreviousStepFeatures(placement, previousMoves);
      const after = optionsAfter.find(optionAfter => pairKeyOf(optionAfter.pairColors) === pair);
      return {
        solve_id: solve.id,
        solver: solve.solver,
        stage,
        pairs_left: unsolvedPairs.length,
        pair,
        chosen: pair === solvedPair ? 1 : 0,
        free_pair: isFreePair(option) ? 1 : 0,
        free_pair_lost: isFreePair(option) && pair !== solvedPair && !(after && isFreePair(after)) ? 1 : 0,
        alg: cube3x3.format(option.moves),
        ...option.position,
        ...previousStepFeatures,
        averageVisibleDuringPreviousStep: previousStepFeatures.averageVisibleDuringPreviousStep.toFixed(4),
      };
    });
  }));
writeCsvRecords(PAIR_CHOICES_PATH, pairChoices);
console.log(`${solves.length} solves selected. Left out ${noAlgCount} choices with no known alg for the solver's pair.`);
console.log(`Wrote ${choiceCount} choices (${pairChoices.length} pairs) to ${path.relative(ROOT, PAIR_CHOICES_PATH)}.`);
