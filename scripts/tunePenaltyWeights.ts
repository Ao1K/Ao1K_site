import * as fs from 'fs';
import * as path from 'path';
import {
  approximateFingertricks,
  evaluatePath,
  loadFingertrickTable,
  nearestDistinctRival,
  PENALTY_FEATURES,
  penaltyWeights,
} from '../composables/recon/fingertrickApproximator';
import type { FingertrickPath, FramePolicy, PenaltyWeights } from '../composables/recon/fingertrickApproximator';
import type { Move3x3 } from '../utils/parser/cube3x3';
import { maximizeLinearProgram } from './linearProgram';
import type { UpperBoundConstraint } from './linearProgram';
import { fingertrickFixtures, parseFixtureAlg } from './fingertrickFixtures';

const MAX_WEIGHT = 16;
const WEIGHT_SUM_TIE_BREAK = 1e-3;
const MAX_ROUNDS = 50;
const MARGIN_EPSILON = 1e-6;
const DECIMALS = 4;

const ROOT = path.resolve(__dirname, '..');
const table = loadFingertrickTable(
  fs.readFileSync(path.join(ROOT, 'utils/fingertrickCategorical.csv'), 'utf8'),
  fs.readFileSync(path.join(ROOT, 'utils/fingertrickContacts.json'), 'utf8'),
);

type TuningFixture = {
  index: number;
  alg: string;
  moves: Move3x3[];
  ownerSteps: string[];
  owner: FingertrickPath;
  framePolicy: FramePolicy | undefined;
  rivals: Map<string, FingertrickPath>;
};

type RivalConstraint = { fixture: TuningFixture; rival: FingertrickPath; discomfortGap: number; featureGaps: number[] };

type TuningResult = { weights: PenaltyWeights; margin: number };

function pathKey(trickPath: FingertrickPath) {
  return trickPath.steps.map(step => step.category).join(' ');
}

function formatPenalties(trickPath: FingertrickPath) {
  return PENALTY_FEATURES
    .filter(feature => trickPath.penalties[feature] > 0)
    .map(feature => `${feature} ${trickPath.penalties[feature]}`)
    .join(', ') || 'none';
}

function buildTuningFixtures(): TuningFixture[] {
  const fixtures: TuningFixture[] = [];
  for (const fixture of fingertrickFixtures) {
    if (fixture.framePolicy === 'explore') {
      console.log(`skipped ${fixture.index}: explore fixture`);
      continue;
    }
    const moves = parseFixtureAlg(fixture.alg);
    const owner = evaluatePath(moves, fixture.steps, table, fixture.framePolicy);
    if ('error' in owner) {
      console.log(`skipped ${fixture.index}: owner path is not valid: ${owner.error}`);
      continue;
    }
    fixtures.push({
      index: fixture.index,
      alg: fixture.alg,
      moves,
      ownerSteps: fixture.steps,
      owner,
      framePolicy: fixture.framePolicy,
      rivals: new Map(),
    });
  }
  return fixtures;
}

function addNearestRivals(fixtures: TuningFixture[], weights: PenaltyWeights) {
  let added = 0;
  for (const fixture of fixtures) {
    const { rival } = nearestDistinctRival(fixture.moves, fixture.owner, table, fixture.framePolicy, weights);
    if (!rival || fixture.rivals.has(pathKey(rival))) continue;
    fixture.rivals.set(pathKey(rival), rival);
    added++;
  }
  return added;
}

function collectConstraints(fixtures: TuningFixture[]): RivalConstraint[] {
  return fixtures.flatMap(fixture => {
    return [...fixture.rivals.values()].map(rival => ({
      fixture,
      rival,
      discomfortGap: rival.discomfort - fixture.owner.discomfort,
      featureGaps: PENALTY_FEATURES.map(feature => rival.penalties[feature] - fixture.owner.penalties[feature]),
    }));
  });
}

function buildWeightRows(constraints: RivalConstraint[], marginShift: number): UpperBoundConstraint[] {
  const marginColumn = PENALTY_FEATURES.length;
  const row = (entries: Record<number, number>, bound: number): UpperBoundConstraint => ({
    coefficients: Array.from({ length: marginColumn + 1 }, (_, column) => entries[column] ?? 0),
    bound,
  });
  const softColumn = PENALTY_FEATURES.indexOf('softRegrip');
  const hardColumn = PENALTY_FEATURES.indexOf('hardRegrip');

  const marginRows = constraints.map(constraint => row(
    { ...constraint.featureGaps.map(gap => -gap), [marginColumn]: 1 },
    constraint.discomfortGap + marginShift,
  ));
  const weightCaps = PENALTY_FEATURES.map((_, column) => row({ [column]: 1 }, MAX_WEIGHT));
  const hardAtLeastSoft = row({ [softColumn]: 1, [hardColumn]: -1 }, 0);
  const marginCap = row({ [marginColumn]: 1 }, 2 * marginShift);
  return [...marginRows, ...weightCaps, hardAtLeastSoft, marginCap];
}

function solveWeights(constraints: RivalConstraint[]): TuningResult {
  const marginColumn = PENALTY_FEATURES.length;
  const largestGap = Math.max(0, ...constraints.map(constraint =>
    Math.abs(constraint.discomfortGap) + MAX_WEIGHT * constraint.featureGaps.reduce((sum, gap) => sum + Math.abs(gap), 0)));
  // the solver needs every variable ≥ 0 and the origin feasible, but the margin can be negative. The LP solves for margin + marginShift, and the shift is subtracted afterward.
  const marginShift = largestGap + 1;

  const objective = [...PENALTY_FEATURES.map(() => -WEIGHT_SUM_TIE_BREAK), 1];
  const result = maximizeLinearProgram(objective, buildWeightRows(constraints, marginShift));
  if (result.status !== 'optimal') throw new Error('the weight LP is unbounded');
  const weights = Object.fromEntries(
    PENALTY_FEATURES.map((feature, column) => [feature, Number(result.values[column].toFixed(DECIMALS))]),
  ) as PenaltyWeights;
  return { weights, margin: result.values[marginColumn] - marginShift };
}

function tuneWeights(fixtures: TuningFixture[]): TuningResult {
  let tuned: TuningResult = { weights: { ...penaltyWeights }, margin: -Infinity };
  for (let round = 1; round <= MAX_ROUNDS; round++) {
    const added = addNearestRivals(fixtures, tuned.weights);
    if (added === 0 && round > 1) break;
    tuned = solveWeights(collectConstraints(fixtures));
    const rivalTotal = fixtures.reduce((sum, fixture) => sum + fixture.rivals.size, 0);
    console.log(`round ${round}: ${added} new rivals (${rivalTotal} total), margin ${tuned.margin.toFixed(3)}`);
  }
  return tuned;
}

function printBindingConstraints(fixtures: TuningFixture[], { weights, margin }: TuningResult) {
  const bindingConstraints = collectConstraints(fixtures).filter(constraint => {
    const weightedGap = PENALTY_FEATURES.reduce((sum, feature, column) => sum + weights[feature] * constraint.featureGaps[column], 0);
    return constraint.discomfortGap + weightedGap <= margin + 1e-3;
  });

  console.log(`\nNo weights put every owner path strictly ahead of its rivals. Best margin: ${margin.toFixed(3)}`);
  console.log('Constraints at that margin:');
  for (const { fixture, rival } of bindingConstraints) {
    console.log(`\n  ${fixture.index}  ${fixture.alg}`);
    console.log(`    owner: discomfort ${fixture.owner.discomfort}; ${formatPenalties(fixture.owner)}`);
    console.log(`           ${pathKey(fixture.owner)}`);
    console.log(`    rival: discomfort ${rival.discomfort}; ${formatPenalties(rival)}`);
    console.log(`           ${pathKey(rival)}`);
  }
}

function measureFixtureMargin(fixture: TuningFixture, weights: PenaltyWeights) {
  const owner = evaluatePath(fixture.moves, fixture.ownerSteps, table, fixture.framePolicy, weights);
  const found = approximateFingertricks(fixture.moves, table, fixture.framePolicy, weights);
  const { rival, equivalents } = nearestDistinctRival(fixture.moves, fixture.owner, table, fixture.framePolicy, weights);
  const ownerCost = 'error' in owner ? NaN : owner.cost;
  const tieBreakPicksOwner = !('error' in found) && pathKey(found) === fixture.ownerSteps.join(' ');
  return { fixture, rival, equivalents, tieBreakPicksOwner, fixtureMargin: rival ? rival.cost - ownerCost : Infinity };
}

function printFixtureMargins(fixtures: TuningFixture[], weights: PenaltyWeights) {
  const fixtureMargins = fixtures
    .map(fixture => measureFixtureMargin(fixture, weights))
    .sort((a, b) => a.fixtureMargin - b.fixtureMargin);

  console.log('\nPer-fixture margin with these weights (nearest rival cost − owner cost; equivalent paths are left to the tie-break):');
  for (const { fixture, rival, equivalents, tieBreakPicksOwner, fixtureMargin } of fixtureMargins) {
    const status = tieBreakPicksOwner && fixtureMargin > MARGIN_EPSILON ? 'ok  ' : 'FAIL';
    const equivalentNote = equivalents.length > 0 ? `  (${equivalents.length} equivalent${tieBreakPicksOwner ? '' : ', tie-break picks another'})` : '';
    console.log(`  ${status} ${String(fixture.index).padEnd(3)}${fixtureMargin.toFixed(3).padStart(8)}  ${fixture.alg}${equivalentNote}`);
    if (rival && fixtureMargin < 1) console.log(`                    rival: ${pathKey(rival)}`);
  }
}

function printWeights({ weights, margin }: TuningResult) {
  console.log(`\nCurrent penaltyWeights: ${JSON.stringify(penaltyWeights)}`);
  console.log(`Margin: ${margin.toFixed(3)}. Paste into composables/recon/fingertrickApproximator.ts:\n`);
  console.log('export const penaltyWeights: PenaltyWeights = {');
  for (const feature of PENALTY_FEATURES) console.log(`  ${feature}: ${weights[feature]},`);
  console.log('};');
}

const fixtures = buildTuningFixtures();
const tuned = tuneWeights(fixtures);
if (tuned.margin <= MARGIN_EPSILON) printBindingConstraints(fixtures, tuned);
printFixtureMargins(fixtures, tuned.weights);
printWeights(tuned);
