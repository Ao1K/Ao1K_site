const RED = [239, 68, 68];
const GREEN = [34, 197, 94];

export function redToGreenColor(greenness: number): string {
  const greenShare = Math.max(0, Math.min(1, greenness));
  const channels = RED.map((red, index) => Math.round(red + greenShare * (GREEN[index] - red)));
  return `rgb(${channels.join(', ')})`;
}
