export function wholeSeconds(x: number): number {
  return Number.isFinite(x) ? Math.max(0, Math.floor(x)) : 0
}
