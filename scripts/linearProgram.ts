const PIVOT_EPSILON = 1e-12;

export type UpperBoundConstraint = { coefficients: number[]; bound: number };

export type LinearProgramResult =
  | { status: 'optimal'; values: number[]; objective: number }
  | { status: 'unbounded' };

export function maximizeLinearProgram(objective: number[], constraints: UpperBoundConstraint[]): LinearProgramResult {
  const variableCount = objective.length;
  const rowCount = constraints.length;
  const columnCount = variableCount + rowCount + 1;
  const rightHandSide = columnCount - 1;

  const rows = constraints.map((constraint, rowIndex) => {
    if (constraint.coefficients.length !== variableCount) throw new Error(`constraint ${rowIndex} has the wrong number of coefficients`);
    if (constraint.bound < 0) throw new Error(`constraint ${rowIndex} has a negative bound; the origin must be feasible`);
    const row = new Array<number>(columnCount).fill(0);
    constraint.coefficients.forEach((coefficient, column) => { row[column] = coefficient; });
    row[variableCount + rowIndex] = 1;
    row[rightHandSide] = constraint.bound;
    return row;
  });
  const reducedCosts = new Array<number>(columnCount).fill(0);
  objective.forEach((coefficient, column) => { reducedCosts[column] = -coefficient; });
  const basis = constraints.map((_, rowIndex) => variableCount + rowIndex);

  while (true) {
    const entering = reducedCosts.findIndex((reducedCost, column) => column < rightHandSide && reducedCost < -PIVOT_EPSILON);
    if (entering < 0) break;

    let leaving = -1;
    let smallestRatio = Infinity;
    rows.forEach((row, rowIndex) => {
      if (row[entering] <= PIVOT_EPSILON) return;
      const ratio = row[rightHandSide] / row[entering];
      // Bland's rule: on a ratio tie, the lowest basis index leaves. This keeps the simplex from cycling.
      const tiesWithLowerBasis = Math.abs(ratio - smallestRatio) <= PIVOT_EPSILON && basis[rowIndex] < basis[leaving];
      if (ratio < smallestRatio - PIVOT_EPSILON || tiesWithLowerBasis) {
        smallestRatio = ratio;
        leaving = rowIndex;
      }
    });
    if (leaving < 0) return { status: 'unbounded' };

    const pivotRow = rows[leaving];
    const pivot = pivotRow[entering];
    for (let column = 0; column < columnCount; column++) pivotRow[column] /= pivot;
    const eliminate = (target: number[]) => {
      const factor = target[entering];
      if (factor === 0) return;
      for (let column = 0; column < columnCount; column++) target[column] -= factor * pivotRow[column];
    };
    rows.forEach((row, rowIndex) => { if (rowIndex !== leaving) eliminate(row); });
    eliminate(reducedCosts);
    basis[leaving] = entering;
  }

  const values = new Array<number>(variableCount).fill(0);
  basis.forEach((column, rowIndex) => { if (column < variableCount) values[column] = rows[rowIndex][rightHandSide]; });
  return { status: 'optimal', values, objective: reducedCosts[rightHandSide] };
}
