import {
  add,
  angleInArc,
  dot,
  normalize,
  perp,
  scale,
  sub,
  type ArcConnection,
  type Slope,
  type StaticBody,
  type Vec2,
  type Wall,
  type WallCorner,
  type WallEdge,
} from '@/engine'

/** Editor-only geometry helpers (hit-testing, snapping). Pure functions. */

export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y)

export function pointInRect(p: Vec2, center: Vec2, half: Vec2, slop = 0): boolean {
  return Math.abs(p.x - center.x) <= half.x + slop && Math.abs(p.y - center.y) <= half.y + slop
}

/** Shortest distance from point `p` to segment a–b. */
export function distToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const abx = b.x - a.x
  const aby = b.y - a.y
  const len2 = abx * abx + aby * aby
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / len2))
  return Math.hypot(p.x - (a.x + t * abx), p.y - (a.y + t * aby))
}

/**
 * Shortest distance from point `p` to a circular arc (centre `c`, `radius`, swept
 * CCW from `start` to `end`). When `p`'s direction from the centre is within the
 * span, it is the radial gap |dist − radius|; otherwise it is the distance to the
 * nearer arc endpoint. Used to hit-test (and so select) an arc on the canvas.
 */
export function distToArc(p: Vec2, c: Vec2, radius: number, start: number, end: number): number {
  const d = dist(p, c)
  if (d < 1e-9) return radius
  if (angleInArc(Math.atan2(p.y - c.y, p.x - c.x), start, end)) return Math.abs(d - radius)
  const ends = [start, end].map((a) => ({ x: c.x + radius * Math.cos(a), y: c.y + radius * Math.sin(a) }))
  return Math.min(dist(p, ends[0]), dist(p, ends[1]))
}

/** Is point `p` inside the (convex) polygon? Uses a consistent cross-product sign
 *  across all edges (boundary counts as inside). Editor polygon bodies are convex. */
export function pointInPolygon(verts: Vec2[], p: Vec2): boolean {
  let sign = 0
  for (let i = 0; i < verts.length; i++) {
    const a = verts[i]
    const b = verts[(i + 1) % verts.length]
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
    if (Math.abs(cross) < 1e-12) continue
    const s = cross > 0 ? 1 : -1
    if (sign === 0) sign = s
    else if (s !== sign) return false
  }
  return true
}

/** Shortest distance from `p` to a polygon's boundary (min over its edges). */
export function distToPolygon(verts: Vec2[], p: Vec2): number {
  let best = Infinity
  for (let i = 0; i < verts.length; i++) {
    const d = distToSegment(p, verts[i], verts[(i + 1) % verts.length])
    if (d < best) best = d
  }
  return best
}

/** Snap a world point to a grid of `step` meters (0 / falsy = no snap). */
export function snapTo(v: Vec2, step: number): Vec2 {
  if (!step) return v
  return { x: Math.round(v.x / step) * step, y: Math.round(v.y / step) * step }
}

/** Circumcircle of three points, or null when they are collinear. */
function circumcircle(a: Vec2, b: Vec2, c: Vec2): { center: Vec2; radius: number } | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y))
  if (Math.abs(d) < 1e-12) return null
  const a2 = a.x * a.x + a.y * a.y
  const b2 = b.x * b.x + b.y * b.y
  const c2 = c.x * c.x + c.y * c.y
  const center = {
    x: (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d,
    y: (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d,
  }
  return { center, radius: dist(center, a) }
}

/**
 * Smallest circle enclosing all `pts` (the *minimum enclosing circle*, a.k.a. the
 * true bounding/circumscribed circle). Unlike a circle centred on the centroid,
 * this is the tightest one and — for a triangle — actually passes through the
 * vertices that define it (e.g. a right triangle's hypotenuse midpoint, radius =
 * half the hypotenuse). A minimum circle is fixed by either two points (as a
 * diameter) or three (their circumcircle); with the few vertices a polygon has, we
 * just test every such candidate and keep the smallest that contains every point.
 * Used to author a polygon body so its `position` is the bounding-circle centre and
 * `radius` the bounding radius. Falls back to the first point for < 2 inputs.
 */
export function minEnclosingCircle(pts: Vec2[]): { center: Vec2; radius: number } {
  if (pts.length === 0) return { center: { x: 0, y: 0 }, radius: 0 }
  if (pts.length === 1) return { center: { ...pts[0] }, radius: 0 }
  const EPS = 1e-9
  const contains = (c: { center: Vec2; radius: number }) =>
    pts.every((p) => dist(c.center, p) <= c.radius + EPS)
  let best: { center: Vec2; radius: number } | null = null
  const consider = (c: { center: Vec2; radius: number } | null) => {
    if (c && contains(c) && (!best || c.radius < best.radius)) best = c
  }
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const center = { x: (pts[i].x + pts[j].x) / 2, y: (pts[i].y + pts[j].y) / 2 }
      consider({ center, radius: dist(center, pts[i]) })
      for (let k = j + 1; k < pts.length; k++) consider(circumcircle(pts[i], pts[j], pts[k]))
    }
  }
  // Degenerate fallback (shouldn't happen for a valid polygon): centre on the first
  // point with a radius that reaches the farthest.
  return best ?? { center: { ...pts[0] }, radius: Math.max(...pts.map((p) => dist(pts[0], p))) }
}

/**
 * Build an axis-aligned rectangle (centre + half-extents) from two opposite
 * corners: `fixed` (the diagonal corner that stays put) and `dragged` (the corner
 * the pointer is moving). Each half-extent is clamped to at least `min`; the clamp
 * grows the rect *away* from `fixed` so the fixed corner never shifts. Used for
 * corner-anchored resize of walls/goals and the placement range (drag a vertex,
 * its diagonal opposite is pinned — not centre-symmetric scaling).
 */
export function rectFromCorners(
  fixed: Vec2,
  dragged: Vec2,
  min: number,
): { position: Vec2; half: Vec2 } {
  const sgnx = dragged.x >= fixed.x ? 1 : -1
  const sgny = dragged.y >= fixed.y ? 1 : -1
  const hx = Math.max(min, Math.abs(dragged.x - fixed.x) / 2)
  const hy = Math.max(min, Math.abs(dragged.y - fixed.y) / 2)
  return { position: { x: fixed.x + sgnx * hx, y: fixed.y + sgny * hy }, half: { x: hx, y: hy } }
}

// --- Arc tangent-connection geometry ---------------------------------------
// Primitives the arc solver (doc.ts) and the canvas anchor picker share. A host
// "edge" is a line: a point `A` on it, a unit direction `d`, and the outward unit
// normal `n = perp(d)`. An arc end is tangent to the edge when its centre sits on
// the line through the contact along ±n (so the radius is ⟂ to the edge).

/** A host edge as a line: a point on it, unit direction, outward unit normal. */
export interface EdgeLine {
  A: Vec2
  d: Vec2
  n: Vec2
}

/** Geometry of one of a wall's four axis-aligned edges (outward normal). */
export function wallEdgeLine(w: Wall, edge: WallEdge): EdgeLine {
  const { position: c, half: h } = w
  switch (edge) {
    case 'top':
      return { A: { x: c.x, y: c.y + h.y }, d: { x: 1, y: 0 }, n: { x: 0, y: 1 } }
    case 'bottom':
      return { A: { x: c.x, y: c.y - h.y }, d: { x: 1, y: 0 }, n: { x: 0, y: -1 } }
    case 'left':
      return { A: { x: c.x - h.x, y: c.y }, d: { x: 0, y: 1 }, n: { x: -1, y: 0 } }
    case 'right':
      return { A: { x: c.x + h.x, y: c.y }, d: { x: 0, y: 1 }, n: { x: 1, y: 0 } }
  }
}

/** World position of one of a wall's four corners. */
export function wallCornerPos(w: Wall, corner: WallCorner): Vec2 {
  const sx = corner === 'tl' || corner === 'bl' ? -1 : 1
  const sy = corner === 'tl' || corner === 'tr' ? 1 : -1
  return { x: w.position.x + sx * w.half.x, y: w.position.y + sy * w.half.y }
}

/** The two wall edges meeting at a corner: [horizontal, vertical]. */
export function cornerEdges(corner: WallCorner): [WallEdge, WallEdge] {
  const h: WallEdge = corner === 'tl' || corner === 'tr' ? 'top' : 'bottom'
  const v: WallEdge = corner === 'tl' || corner === 'bl' ? 'left' : 'right'
  return [h, v]
}

/** A slope segment as an edge line (direction a→b, normal = perp). */
export function slopeEdgeLine(s: Slope): EdgeLine {
  const d = normalize(sub(s.b, s.a))
  return { A: { ...s.a }, d, n: perp(d) }
}

/** Foot of the perpendicular from `p` onto the (infinite) line through `A` with
 *  unit direction `d`. */
export function footOnLine(p: Vec2, A: Vec2, d: Vec2): Vec2 {
  return add(A, scale(d, dot(sub(p, A), d)))
}

/** Intersection of lines `p1 + t·d1` and `p2 + t·d2`, or null if (near-)parallel. */
export function lineIntersect(p1: Vec2, d1: Vec2, p2: Vec2, d2: Vec2): Vec2 | null {
  const denom = d1.x * d2.y - d1.y * d2.x
  if (Math.abs(denom) < 1e-9) return null
  const t = ((p2.x - p1.x) * d2.y - (p2.y - p1.y) * d2.x) / denom
  return { x: p1.x + t * d1.x, y: p1.y + t * d1.y }
}

/**
 * Hit-test a world point against the walls/slopes in `statics`, resolving an arc
 * tangent anchor: clicking near a wall corner / slope endpoint pins the contact
 * there (tangent to the edge the click came along); clicking along an edge / slope
 * makes the contact slide on that edge. `slop` is the world-space grab radius.
 * Returns the nearest hit (corners take priority over edges) or null.
 */
export function pickArcAnchor(statics: StaticBody[], p: Vec2, slop: number): ArcConnection | null {
  // Holder object (not a bare `let`) so TS keeps the union type across the closure.
  const acc: { best: { conn: ArcConnection; d: number; corner: boolean } | null } = { best: null }
  const consider = (conn: ArcConnection, d: number, corner: boolean) => {
    if (d > slop) return
    // Corners beat edges at equal-ish distance; otherwise nearest wins.
    const b = acc.best
    if (!b || (corner && !b.corner) || (corner === b.corner && d < b.d)) acc.best = { conn, d, corner }
  }
  for (const s of statics) {
    if (s.type === 'wall') {
      for (const corner of ['tl', 'tr', 'bl', 'br'] as const) {
        const cp = wallCornerPos(s, corner)
        const dc = dist(p, cp)
        if (dc <= slop) {
          // Tangent edge = the one the click approached along (dominant offset axis).
          const [hEdge, vEdge] = cornerEdges(corner)
          const off = sub(p, cp)
          const edge = Math.abs(off.x) >= Math.abs(off.y) ? hEdge : vEdge
          consider({ host: s.id, edge, pin: corner }, dc, true)
        }
      }
      for (const edge of ['top', 'bottom', 'left', 'right'] as const) {
        const { A, d } = wallEdgeLine(s, edge)
        const foot = footOnLine(p, A, d)
        // Only count when the foot lies within the edge's extent.
        const along = dot(sub(foot, A), d)
        const halfLen = edge === 'top' || edge === 'bottom' ? s.half.x : s.half.y
        if (Math.abs(along) <= halfLen + slop) consider({ host: s.id, edge }, dist(p, foot), false)
      }
    } else if (s.type === 'slope') {
      const da = dist(p, s.a)
      const db = dist(p, s.b)
      if (da <= slop) consider({ host: s.id, edge: 'slope', pin: 'a' }, da, true)
      if (db <= slop) consider({ host: s.id, edge: 'slope', pin: 'b' }, db, true)
      consider({ host: s.id, edge: 'slope' }, distToSegment(p, s.a, s.b), false)
    }
  }
  return acc.best ? acc.best.conn : null
}
