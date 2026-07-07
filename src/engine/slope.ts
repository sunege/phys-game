import type { Slope } from './types'
import { add, clone, length, scale, sub, type Vec2 } from './vec'

/**
 * Pure geometry helpers for the player-adjustable slope ("可変斜面"). The engine's
 * `step`/collision never call these — a slope collides as an ordinary segment from
 * its current `a`/`b`. They back the `slopeAngle` per-object lever (store), its
 * canvas drag handle (ExperimentCanvas) and the angle overlay (renderer), all of
 * which read/rewrite the endpoints *before* the world reaches `step`. Angles are in
 * degrees, measured from horizontal (CCW positive, world frame where +y is up), of
 * the pivot→free direction.
 */

/** A slope is player-adjustable iff the author set a pivot end and a full angle range. */
export function isAdjustableSlope(s: Slope): boolean {
  return s.pivot != null && s.minAngleDeg != null && s.maxAngleDeg != null
}

/** The pinned end (anchor) — `pivot='b'` ⇒ `b`, otherwise `a`. */
export function slopePivot(s: Slope): Vec2 {
  return s.pivot === 'b' ? s.b : s.a
}

/** The draggable end — opposite of {@link slopePivot}. */
export function slopeFree(s: Slope): Vec2 {
  return s.pivot === 'b' ? s.a : s.b
}

/** Fixed length |a−b|, held constant while the angle changes. */
export function slopeLength(s: Slope): number {
  return length(sub(s.b, s.a))
}

/** Current angle (deg from horizontal) of the pivot→free direction. */
export function slopeAngleDeg(s: Slope): number {
  const d = sub(slopeFree(s), slopePivot(s))
  return (Math.atan2(d.y, d.x) * 180) / Math.PI
}

/** Clamp a target angle (deg) into the slope's authored [min,max] range. */
export function clampSlopeAngleDeg(s: Slope, deg: number): number {
  if (s.minAngleDeg == null || s.maxAngleDeg == null) return deg
  const lo = Math.min(s.minAngleDeg, s.maxAngleDeg)
  const hi = Math.max(s.minAngleDeg, s.maxAngleDeg)
  return Math.max(lo, Math.min(hi, deg))
}

/**
 * Rewrite the free endpoint so pivot→free points at `deg` (from horizontal) at the
 * slope's fixed length, leaving the pivot pinned. Mutates `s`. No-op when the slope
 * isn't adjustable. The angle is clamped to the authored range first.
 */
export function setSlopeAngleDeg(s: Slope, deg: number): void {
  if (!isAdjustableSlope(s)) return
  const pivot = clone(slopePivot(s)) // snapshot before overwriting the other end
  const L = slopeLength(s)
  const r = (clampSlopeAngleDeg(s, deg) * Math.PI) / 180
  const free = add(pivot, scale({ x: Math.cos(r), y: Math.sin(r) }, L))
  if (s.pivot === 'b') {
    s.a = free
    s.b = pivot
  } else {
    s.a = pivot
    s.b = free
  }
}
