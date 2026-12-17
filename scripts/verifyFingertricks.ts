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
import type { FingertrickPath, HandGrips, PenaltyCounts } from '../composables/recon/fingertrickApproximator';
import { ROTATE_3X3 } from '../utils/parser/cube3x3';
import { fingertrickFixtures, parseFixtureAlg } from './fingertrickFixtures';

const COST_MARGIN_EPSILON = 1e-6;

const ROOT = path.resolve(__dirname, '..');
const table = loadFingertrickTable(
  fs.readFileSync(path.join(ROOT, 'utils/fingertrickCategorical.csv'), 'utf8'),
  fs.readFileSync(path.join(ROOT, 'utils/fingertrickContacts.json'), 'utf8'),
);

function removeGripInfo(categories: string[]) {
  return categories
    .filter(category => !category.includes('regrip') && category !== 'h-reframe')
    .map(category => category.replace(/-?\d-?\d(r-?\d+)?$/, ''))
    .join(' ');
}

const formatPenalties = (penalties: PenaltyCounts) =>
  PENALTY_FEATURES
    .filter(feature => penalties[feature] > 0)
    .map(feature => `${feature} ${penalties[feature]}`)
    .join(', ');

const formatCost = (cost: number) => String(Number(cost.toFixed(4)));

function summarize(path: FingertrickPath) {
  return `cost ${formatCost(path.cost)}, discomfort ${path.discomfort}, penalties: ${formatPenalties(path.penalties) || 'none'}`;
}

function printBreakdown(title: string, path: FingertrickPath) {
  const entriesByCategory = new Map([...table.entries.values()].flat().map(entry => [entry.category, entry]));
  const header = ['#', 'written', 'step', 'csv row', 'entry', 'contact', 'penalties', 'cost'];
  const rows = path.steps.map((step, stepIndex) => {
    const entry = entriesByCategory.get(step.category);
    return [
      String(stepIndex + 1),
      step.written ?? '',
      step.category,
      entry ? String(entry.csvRow) : '',
      entry ? String(entry.discomfort ?? 0) : '',
      entry ? String(step.discomfort - (entry.discomfort ?? 0)) : '',
      formatPenalties(step.penalties),
      formatCost(step.cost),
    ];
  });
  const totals = ['', '', 'total', '', '', '', formatPenalties(path.penalties), formatCost(path.cost)];
  const widths = header.map((_, column) => Math.max(...[header, ...rows, totals].map(row => row[column].length)));
  const formatRow = (row: string[]) => row.map((cell, column) => cell.padEnd(widths[column])).join('  ');
  console.log(`\n${title}: discomfort ${path.discomfort}, cost ${formatCost(path.cost)}`);
  console.log(formatRow(header));
  console.log(widths.map(width => '-'.repeat(width)).join('  '));
  rows.forEach(row => console.log(formatRow(row)));
  console.log(formatRow(totals));
}


function debugSingleIndex(index: string) {
  const fixture = fingertrickFixtures.find(candidate => candidate.index === Number(index));
  if (!fixture) {
    console.log(`No fixture with index ${index}`);
    process.exit(1);
  }
  const moves = parseFixtureAlg(fixture.alg);
  console.log(`${fixture.index}  ${fixture.alg}`);
  console.log(`Weights: ${JSON.stringify(penaltyWeights)}. Step cost = entry + contact + Σ weight · penalty.`);
  const result = approximateFingertricks(moves, table, fixture.framePolicy);
  if ('error' in result) console.log(`\nSearch failed: ${result.error}`);
  else printBreakdown('Search result', result);
  const ownerPath = evaluatePath(moves, fixture.steps, table, fixture.framePolicy);
  if ('error' in ownerPath) console.log(`\nExpected path is not valid: ${ownerPath.error}`);
  else {
    printBreakdown('Expected path', ownerPath);
    const { rival, equivalents } = nearestDistinctRival(moves, ownerPath, table, fixture.framePolicy);
    equivalents.forEach((equivalent, equivalentIndex) => printBreakdown(`Equivalent path ${equivalentIndex + 1}`, equivalent));
    if (rival) printBreakdown('Nearest rival', rival);
  }
  process.exit(0);
}

function runFullVerification() {
  let mismatches = 0;

  for (const fixture of fingertrickFixtures) {
    const moves = parseFixtureAlg(fixture.alg);
    const result = approximateFingertricks(moves, table, fixture.framePolicy);
    const expected = fixture.steps.join(' ');
    const expectedAlg = removeGripInfo(fixture.steps);
    const label = `${String(fixture.index).padEnd(3)}${fixture.alg}`;
    if ('error' in result) {
      mismatches++;
      console.log(`FAIL ${label}\n  expected: ${expected}\n            ${expectedAlg}\n  search error: ${result.error}`);
      continue;
    }
    const actualCategories = result.steps.map(step => step.category);
    const actual = actualCategories.join(' ');
    if (actual === expected) {
      const { rival, equivalents } = nearestDistinctRival(moves, result, table, fixture.framePolicy);
      const margin = rival ? rival.cost - result.cost : Infinity;
      const equivalentNote = equivalents.length > 0 ? `, ${equivalents.length} equivalent` : '';
      if (margin > COST_MARGIN_EPSILON) {
        console.log(`ok   ${label}  (margin ${formatCost(margin)}${equivalentNote})`);
        continue;
      }
      mismatches++;
      console.log(`TIE  ${label}\n  expected: ${expected}\n            ${summarize(result)}\n  tied:     ${rival!.steps.map(step => step.category).join(' ')}\n            ${summarize(rival!)}`);
      continue;
    }
    mismatches++;
    const ownerPath = evaluatePath(moves, fixture.steps, table, fixture.framePolicy);
    const ownerSummary = 'error' in ownerPath ? `not a valid path: ${ownerPath.error}` : summarize(ownerPath);
    console.log(`FAIL ${label}\n  expected: ${expected}\n            ${expectedAlg}\n            ${ownerSummary}\n  actual:   ${actual}\n            ${removeGripInfo(actualCategories)}\n            ${summarize(result)}`);
  }

  console.log(`\n${fingertrickFixtures.length} fixtures, ${mismatches} mismatches`);

  const tiltMismatches: string[] = [];
  const tiltMissing: string[] = [];
  for (const entries of table.entries.values()) {
    for (const entry of entries.filter(entry => entry.roll === 0)) {
      const tiltedMove = ROTATE_3X3.x[entry.move];
      const tiltedStart: HandGrips = [entry.start[0] - 1, entry.start[1] + 1];
      const inRange = [...entry.start, ...tiltedStart].every(grip => Math.abs(grip) <= 1);
      const thumbsShareFace = tiltedStart[0] !== 0 && tiltedStart[0] === -tiltedStart[1];
      if (!inRange || thumbsShareFace) continue;
      const tiltedEntry = table.entries.get(tiltedMove)?.find(candidate =>
        candidate.roll === 0 && candidate.start[0] === tiltedStart[0] && candidate.start[1] === tiltedStart[1]);
      const tiltedCategory = `${tiltedMove}${tiltedStart[0]}${tiltedStart[1]}`;
      if (!tiltedEntry) {
        tiltMissing.push(`  ${entry.category.padEnd(8)} has no ${tiltedCategory}`);
        continue;
      }
      if (tiltedEntry.discomfort === entry.discomfort) continue;
      tiltMismatches.push(`  ${entry.category.padEnd(8)} ${String(entry.discomfort).padEnd(4)} (row ${entry.csvRow})  ${tiltedEntry.category.padEnd(8)} ${tiltedEntry.discomfort} (row ${tiltedEntry.csvRow})`);
    }
  }
  console.log(`\nTilt-equivalent entries with different discomfort: ${tiltMismatches.length}`);
  for (const line of tiltMismatches) console.log(line);
  console.log(`\nTilt-equivalent entries missing from the table: ${tiltMissing.length}`);
  for (const line of tiltMissing) console.log(line);

  if (mismatches > 0) process.exit(1);
}

const requestedIndex = process.argv[2];
if (requestedIndex !== undefined) {
  debugSingleIndex(requestedIndex);
} else {
  runFullVerification();
}




