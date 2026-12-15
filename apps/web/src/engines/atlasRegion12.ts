// Coordinates remain in the shared world frame, including bilateral meshes.
export type AtlasPoint12 = [number, number, number];
export type AtlasBounds12 = { bounds_min_m: AtlasPoint12; bounds_max_m: AtlasPoint12 };
export type AtlasSide12 = 'left' | 'right' | 'midline' | 'both';

export function matchesSide12(side: AtlasSide12, selection: Exclude<AtlasSide12, 'midline'>) {
  return selection === 'both' || side === 'midline' || side === 'both' || side === selection;
}

export function regionFrame12(entries: readonly AtlasBounds12[], fovY: number, aspect: number) {
  if (!entries.length || !Number.isFinite(fovY) || fovY <= 0 || fovY >= 180 ||
      !Number.isFinite(aspect) || aspect <= 0) return null;
  const lo: AtlasPoint12 = [Infinity, Infinity, Infinity];
  const hi: AtlasPoint12 = [-Infinity, -Infinity, -Infinity];
  for (const e of entries) {
    if (e.bounds_min_m?.length !== 3 || e.bounds_max_m?.length !== 3) return null;
    for (let i = 0; i < 3; i++) {
      const a = e.bounds_min_m[i], b = e.bounds_max_m[i];
      if (!Number.isFinite(a) || !Number.isFinite(b) || a > b) return null;
      lo[i] = Math.min(lo[i], a);
      hi[i] = Math.max(hi[i], b);
    }
  }
  const center: AtlasPoint12 = [(lo[0]+hi[0])/2, (lo[1]+hi[1])/2, (lo[2]+hi[2])/2];
  const radius = Math.hypot(hi[0]-lo[0],hi[1]-lo[1],hi[2]-lo[2]) / 2;
  const half = Math.atan(Math.tan(fovY * Math.PI / 360) * Math.min(1, aspect));
  const distance = 1.12 * radius / Math.sin(half);
  if (radius <= 0 || !Number.isFinite(distance) || !center.every(Number.isFinite)) return null;
  return {center, radius, distance};
}

// Pass only entries from the selected region. Never treat a file conversion as review.
export function eligibleAtlas12<T extends { structure_id: string; technical_status: string }>(
  entries: readonly T[], renderedVisible: ReadonlySet<string>, reviewed: ReadonlySet<string>,
) {
  const counts = new Map<string, number>();
  for (const e of entries) counts.set(e.structure_id, (counts.get(e.structure_id) ?? 0) + 1);
  return entries.filter(e => e.technical_status === 'converted_ok' && !!e.structure_id.trim() &&
    counts.get(e.structure_id) === 1 && renderedVisible.has(e.structure_id) && reviewed.has(e.structure_id));
}
