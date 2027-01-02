export function boundedPressure(x: number): number {
  return Number.isNaN(x) ? 0.5 : Math.max(0.1, Math.min(1, x))
}
