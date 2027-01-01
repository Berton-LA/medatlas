export function boundedZoom(x: number): number {
  return Number.isNaN(x) ? 1 : Math.max(1, Math.min(1024, x))
}
