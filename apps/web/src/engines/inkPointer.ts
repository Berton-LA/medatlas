/**
 * MedAtlas 2.1 — Section F (F01a): Pointer-ID Lifecycle Guard
 *
 * Ensures a secondary finger/palm touch moving or lifting NEVER hijacks or prematurely
 * ends an active Apple Pencil stroke, preserves single pen taps (dots), and ensures
 * pointercancel / lostpointercapture discard drafts instead of committing crops.
 */

export interface ActivePointerState {
  pointerId: number | null;
  pointerType: string | null;
}

export function createIdlePointerState(): ActivePointerState {
  return { pointerId: null, pointerType: null };
}

export function shouldAcceptPointerDown(
  current: ActivePointerState,
  incomingPointerId: number,
  incomingPointerType: string
): boolean {
  if (current.pointerId !== null) {
    // Active stroke already in progress -> ignore secondary finger/palm!
    return false;
  }
  return Number.isFinite(incomingPointerId) && Boolean(incomingPointerType);
}

export function isMatchingActivePointer(
  current: ActivePointerState,
  eventPointerId: number
): boolean {
  return current.pointerId !== null && current.pointerId === eventPointerId;
}

export function shouldCommitStrokePointCount(pointCount: number): boolean {
  // Single pen tap (dot) has 1 point -> MUST be preserved!
  return pointCount >= 1;
}
