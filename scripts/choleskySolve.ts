export function choleskySolve(matrix: Float64Array, rhs: Float64Array, size: number): Float64Array {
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
