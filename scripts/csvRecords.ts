import * as fs from 'fs';
import { parseCsv } from '../composables/recon/fingertrickApproximator';

export type CsvRecord = Record<string, string>;

export function readCsvRecords(filePath: string): CsvRecord[] {
  const [header, ...rows] = parseCsv(fs.readFileSync(filePath, 'utf8'));
  return rows
    .filter(row => row.length === header.length)
    .map(row => Object.fromEntries(header.map((column, index) => [column, row[index]])));
}

export function writeCsvRecords(filePath: string, records: readonly Record<string, string | number>[]) {
  const columns = Object.keys(records[0]);
  const lines = records.map(record => columns.map(column => {
    const cell = String(record[column]);
    return /[",\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;
  }).join(','));
  fs.writeFileSync(filePath, [columns.join(','), ...lines, ''].join('\n'));
}
