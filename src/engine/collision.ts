import { endpointState } from './forces'
import type { Arc, Ball, Goal, Hazard, Rope, RopePoint, Slope, SpringEnd, StaticBody, Wall, Waypoint, World } from './types'
import {
  add,
  clone,
  dot,
  length,
  lengthSq,
  normalize,
  scale,
  sub,
  vec,
  type Vec2,
} from './vec'

/**
 * A resolved contact between a ball and a static surface.
 * `normal` points from the surface toward the ball (push-out direction).
 * `penetration` is how deep the ball has sunk past the surface (>0 = overlap,
 * <0 = within the detection skin but not yet touching).
 */
export interface Contact {
  normal: Vec2
  penetration: number
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/**
 * Minimum inward normal speed (m/s) for a contact to count as an *impact* that
 * bounces. Slower contacts are treated as resting/settling: their inward normal
 * velocity is absorbed (surface support) with no bounce.
 *
 * Why this exists: a resting ball and an impacting ball are both detected as
 * "in contact", but only the impact should rebound. Keying the bounce on the
 * inward normal speed (rather than on whether the ball happened to penetrate
 * this frame) makes bouncing consistent — without it, whether a fast ball
 * bounced depended on whether the landing frame began inside the resting-contact
 * skin (CONTACT_SKIN), which is essentially random frame phase. It also lets a
 * bounce decay to rest instead of jittering forever: each rebound loses energy,
 * and once the rebound speed drops below this it simply settles.
 *
 * Must exceed the per-frame gravity velocity (g·dt ≈ 0.33 m/s at the 2G max) so
 * a ball merely resting under gravity is never mistaken for an impact.
 */
export const RESTITUTION_SPEED_THRESHOLD = 0.5

/** Restitution to apply for a given inward normal speed: 0 below the impact
 *  threshold (settle, no bounce), the body's coefficient at/above it. */
const restitutionFor = (ball: Ball, inwardSpeed: number): number =>
  inwardSpeed > RESTITUTION_SPEED_THRESHOLD ? ball.restitution : 0

/**
 * Circle vs axis-aligned rectangle. `skin` enlarges the detection radius so a
 * resting ball still counts as in contact (used by the pre-move velocity pass).
 * Returns null when farther than radius + skin.
 */
export function circleVsWall(ball: Ball, wall: Wall, skin = 0): Contact | null {
  const min = sub(wall.position, wall.half)
  const max = add(wall.position, wall.half)

  // Closest point on the rectangle to the ball center.
  const closest = vec(
    clamp(ball.position.x, min.x, max.x),
    clamp(ball.position.y, min.y, max.y),
  )

  const delta = sub(ball.position, closest)
  const dist = length(delta)

  if (dist > ball.radius + skin) return null

  if (dist > 1e-9) {
    return { normal: scale(delta, 1 / dist), penetration: ball.radius - dist }
  }

  // Center is inside the rectangle: pick the axis of least penetration to escape.
  const dx = Math.min(ball.position.x - min.x, max.x - ball.position.x)
  const dy = Math.min(ball.position.y - min.y, max.y - ball.position.y)
  if (dx < dy) {
    const sign = ball.position.x < wall.position.x ? -1 : 1
    return { normal: vec(sign, 0), penetration: ball.radius + dx }
  }
  const sign = ball.position.y < wall.position.y ? -1 : 1
  return { normal: vec(0, sign), penetration: ball.radius + dy }
}

/** Circle vs line segment (the slope surface). See `circleVsWall` for `skin`. */
export function circleVsSlope(ball: Ball, slope: Slope, skin = 0): Contact | null {
  const ab = sub(slope.b, slope.a)
  const lenSq = dot(ab, ab)
  // Project ball center onto the segment, clamped to its extent.
  const t = lenSq === 0 ? 0 : clamp(dot(sub(ball.position, slope.a), ab) / lenSq, 0, 1)
  const closest = add(slope.a, scale(ab, t))

  const delta = sub(ball.position, closest)
  const dist = length(delta)
  if (dist > ball.radius + skin) return null

  const normal = dist > 1e-9 ? scale(delta, 1 / dist) : normalize({ x: -ab.y, y: ab.x })
  return { normal, penetration: ball.radius - dist }
}

/**
 * Normalised CCW span from `start` to `end` (radians), in the range (0, 2π]. A
 * non-positive authored difference wraps once; a zero or full difference becomes a
 * full circle (2π).
 */
export function arcSpan(start: number, end: number): number {
  const TWO_PI = Math.PI * 2
  let span = end - start
  while (span <= 0) span += TWO_PI
  return Math.min(span, TWO_PI)
}

/** Is angle θ within the arc swept CCW from `start` to `end`? Handles wraparound;
 *  a full-circle span (≥ 2π) matches every angle. */
export function angleInArc(theta: number, start: number, end: number): boolean {
  const TWO_PI = Math.PI * 2
  const span = arcSpan(start, end)
  if (span >= TWO_PI - 1e-9) return true
  let rel = (theta - start) % TWO_PI
  if (rel < 0) rel += TWO_PI
  return rel <= span + 1e-9
}

/**
 * Circle vs circular arc (see the `Arc` type). The arc is part of a circle (centre
 * `arc.position`, radius `arc.radius`) within its angular span; `concave` chooses
 * the solid side:
 *  - convex (default): the solid is the disc, the ball rides the outside, so a
 *    contact occurs as the centre distance approaches radius + ball.radius and the
 *    normal points radially outward (centre → ball).
 *  - concave: the solid is outside the circle, the ball rides the inside, so a
 *    contact occurs as the distance approaches radius − ball.radius and the normal
 *    points radially inward (ball → centre).
 * The contact direction is along (ball − centre) either way; it only counts when
 * that direction lies within the arc's span (the surface exists only along the
 * drawn arc). `skin` enlarges the band so a resting ball registers in the pre-move
 * pass.
 *
 * The arc is a *one-sided thin* surface: a contact only registers while the ball
 * disc still overlaps the arc curve. Once the centre has passed entirely to the
 * back side (penetration beyond one ball diameter) the ball is behind the surface
 * and there is no contact — otherwise a ball authored on the wrong side (e.g.
 * dropped above the rim of a concave bowl, or inside a convex disc) would be
 * snapped across the whole gap to the surface in a single resolve step. Returns
 * null when not in contact, off-span, or behind the surface.
 */
export function circleVsArc(ball: Ball, arc: Arc, skin = 0): Contact | null {
  const d = sub(ball.position, arc.position)
  const dist = length(d)
  if (dist < 1e-9) return null // centre coincides — radial direction undefined
  if (!angleInArc(Math.atan2(d.y, d.x), arc.startAngle, arc.endAngle)) return null
  const radial = scale(d, 1 / dist) // unit centre → ball
  const maxDepth = 2 * ball.radius + skin // curve no longer overlaps the ball beyond this

  if (arc.concave) {
    // Ball inside the bowl: it strays past the surface when dist + r exceeds radius.
    const penetration = dist + ball.radius - arc.radius
    if (penetration < -skin || penetration > maxDepth) return null
    return { normal: scale(radial, -1), penetration }
  }
  // Convex: ball outside the disc; in contact when closer than radius + r.
  const penetration = arc.radius + ball.radius - dist
  if (penetration < -skin || penetration > maxDepth) return null
  return { normal: radial, penetration }
}

// --- Convex polygon bodies (translation-only point masses) ------------------
// A ball may carry an optional convex `shape` (vertex offsets from its centre) and
// then collides as a convex polygon instead of a circle — while still moving as a
// point mass (no rotation, see `Ball.shape`). Contacts are found by the Separating
// Axis Theorem, which yields the same `{ normal, penetration }` the circle tests do,
// so the existing velocity/penetration responses (resolveContactVelocity /
// resolvePenetration / resolveBallPair) handle a polygon unchanged. A shape-free
// ball never reaches this code, so circle-only worlds stay bit-identical.

/** World-space vertices of a polygon ball (centre + each offset). Empty if no shape. */
export function polygonWorldVerts(ball: Ball): Vec2[] {
  return ball.shape ? ball.shape.map((v) => add(ball.position, v)) : []
}

/** [min, max] of vertices projected onto a (unit) axis. */
function projectVerts(verts: Vec2[], axis: Vec2): { min: number; max: number } {
  let min = Infinity
  let max = -Infinity
  for (const v of verts) {
    const p = dot(v, axis)
    if (p < min) min = p
    if (p > max) max = p
  }
  return { min, max }
}

/** Unit edge normals of a polygon (one per edge), skipping degenerate edges. */
function polygonAxes(verts: Vec2[]): Vec2[] {
  const axes: Vec2[] = []
  for (let i = 0; i < verts.length; i++) {
    const edge = sub(verts[(i + 1) % verts.length], verts[i])
    const n = normalize({ x: -edge.y, y: edge.x })
    if (n.x !== 0 || n.y !== 0) axes.push(n)
  }
  return axes
}

/**
 * SAT contact between convex shapes A and B over a candidate axis set: returns the
 * minimum-overlap axis as the contact normal — oriented from B toward A's centre,
 * i.e. the push-A-out-of-B direction — and the overlap as the penetration (which is
 * negative within the `skin` band: a resting near-contact, exactly like
 * `circleVsWall`). Null when some axis separates the shapes by more than `skin`.
 * `axes` must be unit vectors and include every edge normal of both shapes for a
 * correct convex test.
 */
function satContact(
  vertsA: Vec2[],
  vertsB: Vec2[],
  axes: Vec2[],
  centreA: Vec2,
  centreB: Vec2,
  skin: number,
): Contact | null {
  let minOverlap = Infinity
  let bestAxis = axes[0]
  for (const axis of axes) {
    const a = projectVerts(vertsA, axis)
    const b = projectVerts(vertsB, axis)
    const overlap = Math.min(a.max, b.max) - Math.max(a.min, b.min)
    if (overlap < -skin) return null // separating axis (beyond the skin) ⇒ no contact
    if (overlap < minOverlap) {
      minOverlap = overlap
      bestAxis = axis
    }
  }
  // Orient the normal from B toward A (the direction that pushes A out of B).
  const normal = dot(bestAxis, sub(centreA, centreB)) < 0 ? scale(bestAxis, -1) : bestAxis
  return { normal, penetration: minOverlap }
}

/** Convex polygon ball vs axis-aligned wall (SAT). Normal points out of the wall
 *  toward the ball, like `circleVsWall`; `skin` enlarges the band so a resting
 *  polygon registers in the pre-move pass. */
export function polygonVsWall(ball: Ball, wall: Wall, skin = 0): Contact | null {
  const verts = polygonWorldVerts(ball)
  if (verts.length < 3) return null
  const min = sub(wall.position, wall.half)
  const max = add(wall.position, wall.half)
  const wallVerts = [min, vec(max.x, min.y), max, vec(min.x, max.y)]
  const axes = polygonAxes(verts)
  axes.push(vec(1, 0), vec(0, 1)) // the wall's own (axis-aligned) face normals
  return satContact(verts, wallVerts, axes, ball.position, wall.position, skin)
}

/** Convex polygon ball vs slope segment (SAT; the segment is a 2-vertex shape).
 *  Double-sided like `circleVsSlope` — the normal points toward the ball centre. The
 *  segment direction is an axis too, so the surface stops acting past its endpoints. */
export function polygonVsSlope(ball: Ball, slope: Slope, skin = 0): Contact | null {
  const verts = polygonWorldVerts(ball)
  if (verts.length < 3) return null
  const ab = sub(slope.b, slope.a)
  if (lengthSq(ab) < 1e-12) return null
  const dir = normalize(ab)
  const centre = scale(add(slope.a, slope.b), 0.5)
  const axes = polygonAxes(verts)
  axes.push({ x: -dir.y, y: dir.x }, dir) // segment normal + along-segment axis
  return satContact(verts, [slope.a, slope.b], axes, ball.position, centre, skin)
}

/** Is point `p` inside this convex polygon (consistent cross-product sign, either
 *  winding)? Boundary points count as inside. */
function pointInConvexPoly(verts: Vec2[], p: Vec2): boolean {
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

/** Closest point on a convex polygon's boundary to `p`, its distance, and whether
 *  `p` lies inside the polygon. Exported so hit-testing (e.g. the canvas's
 *  click-to-select) can match a polygon body's actual outline, not its bounding
 *  circle — works in any consistent 2-D space (world or screen). */
export function closestOnPoly(verts: Vec2[], p: Vec2): { point: Vec2; dist: number; inside: boolean } {
  let cp = verts[0]
  let best2 = Infinity
  for (let i = 0; i < verts.length; i++) {
    const a = verts[i]
    const ab = sub(verts[(i + 1) % verts.length], a)
    const t = clamp(dot(sub(p, a), ab) / Math.max(lengthSq(ab), 1e-12), 0, 1)
    const q = add(a, scale(ab, t))
    const d2 = lengthSq(sub(p, q))
    if (d2 < best2) {
      best2 = d2
      cp = q
    }
  }
  return { point: cp, dist: Math.sqrt(best2), inside: pointInConvexPoly(verts, p) }
}

/**
 * Offset from a ball's centre to its surface in world direction `dir` (any length;
 * normalised internally). For a circle that is `r·dir̂`; for a polygon body it is the
 * point where the ray from the centroid along `dir̂` exits the outline — so a tether /
 * force arrow attaches *on* the actual shape rather than its (larger) bounding circle.
 * Zero for a zero direction. Pure geometry, shared by the engine (the constant-force
 * free-body application point) and the renderer (the constant-force string start), so
 * the drawn string and the FBD arrow agree on where the device grips the body.
 */
export function bodyEdgeOffset(ball: Ball, dir: Vec2): Vec2 {
  const len = Math.hypot(dir.x, dir.y)
  if (len < 1e-12) return vec(0, 0)
  const u = { x: dir.x / len, y: dir.y / len }
  const shape = ball.shape
  if (!shape || shape.length < 3) return scale(u, ball.radius)
  // Ray from the centroid (origin in body frame) along u, intersected with each edge:
  //   a + s·e = t·u,  e = b − a,  pick the smallest t ≥ 0 with s ∈ [0, 1].
  let bestT = Infinity
  for (let i = 0; i < shape.length; i++) {
    const a = shape[i]
    const b = shape[(i + 1) % shape.length]
    const ex = b.x - a.x
    const ey = b.y - a.y
    const denom = u.x * ey - u.y * ex // u × e
    if (Math.abs(denom) < 1e-12) continue // ray parallel to the edge
    const t = (a.x * ey - a.y * ex) / denom // (a × e) / (u × e)
    const s = (a.x * u.y - a.y * u.x) / denom // (a × u) / (u × e)
    if (t >= 0 && s >= -1e-9 && s <= 1 + 1e-9 && t < bestT) bestT = t
  }
  // Convex + centroid inside ⇒ exactly one crossing; fall back to the bounding radius
  // only in the degenerate case where none was found.
  return scale(u, Number.isFinite(bestT) ? bestT : ball.radius)
}

/**
 * Convex polygon ball vs circle ball. The normal points from the polygon toward the
 * circle (push-the-circle-out direction); penetration > 0 = overlap. Uses the
 * closest point on the polygon boundary — a circle's separating axis can be a vertex
 * direction, not an edge normal, so plain edge-normal SAT is insufficient here.
 * Null when not touching.
 */
export function polygonVsCircle(poly: Ball, circle: Ball, skin = 0): Contact | null {
  const verts = polygonWorldVerts(poly)
  if (verts.length < 3) return null
  const p = circle.position
  const r = circle.radius
  const { point: cp, dist, inside } = closestOnPoly(verts, p)
  if (inside) {
    // Circle centre inside the polygon: push it out across the nearest edge.
    const outward = dist > 1e-9 ? scale(sub(cp, p), 1 / dist) : vec(0, 1)
    return { normal: outward, penetration: r + dist }
  }
  // `skin` widens the band so a *resting* (just-touching) contact still registers; the
  // penetration is then negative within the skin (a near-contact), like circleVsWall.
  if (dist >= r + skin) return null
  const normal = dist > 1e-9 ? scale(sub(p, cp), 1 / dist) : vec(0, 1)
  return { normal, penetration: r - dist }
}

/** Convex polygon ball vs convex polygon ball (SAT over both edge-normal sets).
 *  Normal points from `a` toward `b` (the `resolveBallPair` convention); null when
 *  separated by more than `skin`. Touching exactly returns penetration 0; within the
 *  skin band the penetration is negative (a resting near-contact). */
export function polygonVsPolygon(a: Ball, b: Ball, skin = 0): Contact | null {
  const va = polygonWorldVerts(a)
  const vb = polygonWorldVerts(b)
  if (va.length < 3 || vb.length < 3) return null
  const axes = polygonAxes(va)
  for (const ax of polygonAxes(vb)) axes.push(ax)
  // satContact orients the normal from centreB toward centreA, so passing
  // (centreA = b, centreB = a) yields the a→b normal resolveBallPair expects.
  return satContact(va, vb, axes, b.position, a.position, skin)
}

/**
 * Contact between any two dynamic bodies (circle and/or polygon), with the normal in
 * the `resolveBallPair` convention (points from `a` toward `b`). Dispatches by shape:
 * two circles reuse `circleVsCircle` exactly (so circle-only worlds are bit-identical),
 * otherwise a polygon-aware SAT / closest-point test. `skin` widens the band so a
 * resting (just-touching) pair still registers — used by the settle pass so a body
 * resolved to *exactly* touching isn't dropped by float noise; the main collision pass
 * leaves it 0. Null when separated by more than `skin`.
 */
export function bodyVsBody(a: Ball, b: Ball, skin = 0): Contact | null {
  const aPoly = !!a.shape && a.shape.length >= 3
  const bPoly = !!b.shape && b.shape.length >= 3
  if (!aPoly && !bPoly) return circleVsCircle(a, b, skin)
  if (aPoly && bPoly) return polygonVsPolygon(a, b, skin)
  if (aPoly) return polygonVsCircle(a, b, skin) // normal poly(a)→circle(b) = a→b
  const c = polygonVsCircle(b, a, skin) // normal poly(b)→circle(a) = b→a
  return c ? { normal: scale(c.normal, -1), penetration: c.penetration } : null
}

/** The vertex of a polygon farthest along `dir` (its support point). */
function polygonSupport(verts: Vec2[], dir: Vec2): Vec2 {
  let best = verts[0]
  let bestD = -Infinity
  for (const v of verts) {
    const d = dot(v, dir)
    if (d > bestD) {
      bestD = d
      best = v
    }
  }
  return best
}

/**
 * World-space point where a contact between two dynamic bodies acts, `normal` in the
 * a→b convention. Used to place the free-body *contact* arrows at the true contact
 * (so the force on a polygon tracks a ball rolling across it) rather than on a
 * bounding circle:
 *  - circle vs circle: on the line of centres, a.position + r_a·n (unchanged).
 *  - polygon vs circle: the closest point on the polygon to the circle's centre — it
 *    slides along the face as the circle moves over it, so the force follows the ball.
 *  - polygon vs polygon: the centre of the contact face — the midpoint of the two
 *    faces' overlap measured along the tangent, on the contact plane between them.
 *    (Averaging two single support *vertices* lands on a corner of the overlap, which
 *    for a face-to-face contact can sit outside the actually-touching region; taking
 *    the overlap interval's midpoint keeps the point inside the shared contact area.)
 */
export function contactPoint(a: Ball, b: Ball, normal: Vec2): Vec2 {
  const aPoly = !!a.shape && a.shape.length >= 3
  const bPoly = !!b.shape && b.shape.length >= 3
  if (!aPoly && !bPoly) return add(a.position, scale(normal, a.radius))
  if (aPoly && !bPoly) return closestOnPoly(polygonWorldVerts(a), b.position).point
  if (bPoly && !aPoly) return closestOnPoly(polygonWorldVerts(b), a.position).point
  const va = polygonWorldVerts(a)
  const vb = polygonWorldVerts(b)
  const sa = polygonSupport(va, normal) // a's face toward b (deepest along +normal)
  const sb = polygonSupport(vb, scale(normal, -1)) // b's face toward a
  // Contact-plane position along the normal: halfway between the two faces.
  const cn = 0.5 * (dot(sa, normal) + dot(sb, normal))
  // Tangential overlap of the two faces; its midpoint is the centre of the contact.
  const t = vec(-normal.y, normal.x) // unit tangent (normal is unit)
  const ap = projectVerts(va, t)
  const bp = projectVerts(vb, t)
  const lo = Math.max(ap.min, bp.min)
  const hi = Math.min(ap.max, bp.max)
  const ct = lo <= hi ? 0.5 * (lo + hi) : 0.5 * (dot(sa, t) + dot(sb, t))
  // Reconstruct the world point from its (normal, tangent) coordinates (orthonormal).
  return add(scale(normal, cn), scale(t, ct))
}

/**
 * Convex polygon ball vs circular-arc surface (the `Arc` type). Mirrors
 * `circleVsArc`'s conventions — angular-span gate, `concave` chooses the solid side,
 * and a depth cap (2× the bounding radius) rejects a polygon authored behind the
 * surface so it isn't snapped across the gap — but uses the polygon's extreme point
 * instead of the ball centre:
 *  - **convex** (ride the outside of the disc): contact when the polygon's *closest*
 *    point to the centre is within the radius R; normal points radially outward.
 *  - **concave** (ride the inside / a bowl): contact when the polygon's *farthest*
 *    vertex pokes past R; normal points radially inward.
 * Resolved through the standard penetration passes (not the energy-conserving arc
 * solver, which is circle-only), so a coasting block may drift slightly in energy on
 * a long curve — fine for a pushed/resting block. Null when off-span or not touching.
 */
export function polygonVsArc(ball: Ball, arc: Arc, skin = 0): Contact | null {
  const verts = polygonWorldVerts(ball)
  if (verts.length < 3) return null
  const C = arc.position
  const maxDepth = 2 * ball.radius + skin // curve no longer overlaps the body beyond this
  const onSpan = (d: Vec2) => angleInArc(Math.atan2(d.y, d.x), arc.startAngle, arc.endAngle)

  if (arc.concave) {
    // Solid outside the circle; the polygon rides inside and contacts when its
    // farthest vertex pokes past R.
    let far = verts[0]
    let maxD = -Infinity
    for (const v of verts) {
      const d = length(sub(v, C))
      if (d > maxD) {
        maxD = d
        far = v
      }
    }
    const penetration = maxD - arc.radius
    if (penetration < -skin || penetration > maxDepth) return null
    const d = sub(far, C)
    if (length(d) < 1e-9 || !onSpan(d)) return null
    return { normal: scale(normalize(d), -1), penetration } // inward (toward the centre)
  }

  // Convex: solid disc; the polygon rides outside and contacts when its closest
  // point to the centre is within R.
  const { point: cp, dist } = closestOnPoly(verts, C)
  const penetration = arc.radius - dist
  if (penetration < -skin || penetration > maxDepth) return null
  const d = sub(cp, C)
  if (length(d) < 1e-9 || !onSpan(d)) return null
  return { normal: normalize(d), penetration } // outward (centre → polygon)
}

/** Area centroid of a simple polygon (vertex average for a degenerate/zero-area
 *  outline). Used to author a polygon body whose `position` is its centroid. */
export function polygonCentroid(pts: Vec2[]): Vec2 {
  let area = 0
  let cx = 0
  let cy = 0
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]
    const q = pts[(i + 1) % pts.length]
    const cross = p.x * q.y - q.x * p.y
    area += cross
    cx += (p.x + q.x) * cross
    cy += (p.y + q.y) * cross
  }
  if (Math.abs(area) < 1e-9) {
    const sum = pts.reduce((s, p) => add(s, p), vec(0, 0))
    return scale(sum, 1 / pts.length)
  }
  return { x: cx / (3 * area), y: cy / (3 * area) }
}

/** Whether a polygon's vertices form a convex outline (either winding; collinear
 *  edges allowed). A concave or self-intersecting outline returns false. SAT (and
 *  the editor's polygon tool) require convexity. */
export function isConvexPolygon(pts: Vec2[]): boolean {
  if (pts.length < 3) return false
  let sign = 0
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % pts.length]
    const c = pts[(i + 2) % pts.length]
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    if (Math.abs(cross) < 1e-9) continue // collinear vertices — ignore
    const s = cross > 0 ? 1 : -1
    if (sign === 0) sign = s
    else if (s !== sign) return false
  }
  return true
}

/** Convex polygon (world verts) overlapping an axis-aligned rectangle (SAT, exact,
 *  no skin): they overlap unless some axis separates them. Used so a polygon body
 *  triggers a goal/hazard/waypoint by its actual outline, not its bounding circle. */
function polygonOverlapsRect(verts: Vec2[], center: Vec2, half: Vec2): boolean {
  const min = sub(center, half)
  const max = add(center, half)
  const rectVerts = [min, vec(max.x, min.y), max, vec(min.x, max.y)]
  const axes = [...polygonAxes(verts), vec(1, 0), vec(0, 1)] // poly edge normals + rect axes
  for (const axis of axes) {
    const a = projectVerts(verts, axis)
    const b = projectVerts(rectVerts, axis)
    if (a.max < b.min || b.max < a.min) return false // separating axis ⇒ no overlap
  }
  return true
}

/** Ball overlapping an axis-aligned rectangle region (center + half-extents). A
 *  polygon body is tested by its actual outline; a circle by its radius (unchanged,
 *  so circle-only stages stay bit-identical). */
function ballOverlapsRect(ball: Ball, center: Vec2, half: Vec2): boolean {
  if (ball.shape && ball.shape.length >= 3) {
    return polygonOverlapsRect(polygonWorldVerts(ball), center, half)
  }
  const min = sub(center, half)
  const max = add(center, half)
  const closest = vec(clamp(ball.position.x, min.x, max.x), clamp(ball.position.y, min.y, max.y))
  return length(sub(ball.position, closest)) <= ball.radius
}

/** Ball overlapping a goal region (geometry only). */
export function ballInGoal(ball: Ball, goal: Goal): boolean {
  return ballOverlapsRect(ball, goal.position, goal.half)
}

/** Ball touching a hazard region (geometry only). */
export function ballInHazard(ball: Ball, hazard: Hazard): boolean {
  return ballOverlapsRect(ball, hazard.position, hazard.half)
}

/** Ball overlapping a waypoint gate (geometry only). */
export function ballInWaypoint(ball: Ball, waypoint: Waypoint): boolean {
  return ballOverlapsRect(ball, waypoint.position, waypoint.half)
}

/**
 * Waypoints in pass order: by their `order` field (ascending), falling back to
 * their position in the `statics` array when `order` is omitted, with the array
 * position as a stable tiebreak. Both the engine (advancing the gate) and the
 * renderer (numbering / highlighting) use this so they agree on the sequence.
 */
export function orderedWaypoints(statics: StaticBody[]): Waypoint[] {
  return statics
    .map((s, i) => ({ s, i }))
    .filter((e): e is { s: Waypoint; i: number } => e.s.type === 'waypoint')
    .sort((a, b) => (a.s.order ?? a.i) - (b.s.order ?? b.i) || a.i - b.i)
    .map((e) => e.s)
}

export type GoalState = 'none' | 'tooFast' | 'tooSlow' | 'satisfied'

/**
 * Evaluate a ball against a goal, including its arrival-speed window:
 *  - 'none'      not overlapping
 *  - 'tooFast'   overlapping but faster than `maxSpeed` (not a clear)
 *  - 'tooSlow'   overlapping but slower than `minSpeed` (not a clear)
 *  - 'satisfied' overlapping and within the speed window (a clear)
 */
export function goalState(ball: Ball, goal: Goal): GoalState {
  if (!ballInGoal(ball, goal)) return 'none'
  const speed = length(ball.velocity)
  if (goal.maxSpeed != null && speed > goal.maxSpeed) return 'tooFast'
  if (goal.minSpeed != null && speed < goal.minSpeed) return 'tooSlow'
  return 'satisfied'
}

/**
 * Whether the elapsed run time is within a goal's optional arrival-time window
 * (`minTime`/`maxTime`, seconds). A goal with neither bound accepts any time.
 * Checked separately from `goalState` because the elapsed time is a global run
 * property, not a per-ball-instant one — so it gates the clear without colouring
 * the goal's speed feedback.
 */
export function goalTimeOk(goal: Goal, time: number): boolean {
  if (goal.minTime != null && time < goal.minTime) return false
  if (goal.maxTime != null && time > goal.maxTime) return false
  return true
}

/**
 * Whether `goal` accepts `ball` as a clearing body. A goal with no `targetBalls`
 * (or an empty list) accepts any ball (the default). When the list is set, only a
 * ball whose id is listed can satisfy it — letting a stage designate which of
 * several balls must reach the goal.
 */
export function goalAcceptsBall(goal: Goal, ball: Ball): boolean {
  return (
    goal.targetBalls == null ||
    goal.targetBalls.length === 0 ||
    goal.targetBalls.includes(ball.id)
  )
}

/**
 * Velocity-level contact response, applied to a resting/sliding ball BEFORE the
 * position is integrated (so a held ball produces no motion → no creep).
 *
 * 1. Resolves the inward normal velocity (the surface support). A genuine impact
 *    (inward speed > `RESTITUTION_SPEED_THRESHOLD`) is reflected with restitution
 *    here; a resting/settling contact just has its inward normal velocity
 *    removed (no bounce, no creep). `resolvePenetration` applies the identical
 *    rule after moving, so the bounce is the same regardless of which pass
 *    catches the contact.
 * 2. Applies Coulomb friction with two *independent* coefficients, split into two
 *    regimes:
 *    - STATIC (拘束): if the tangential speed is within what the STATIC grip can
 *      fully cancel this step (≤ μ·N/m·dt, μ = `staticFriction`), the ball sticks —
 *      tangential velocity is zeroed and friction exactly balances the driving force.
 *    - KINETIC (動摩擦): otherwise the contact has broken free and slides; friction
 *      removes μ′·N/m·dt of tangential speed (μ′ = `kineticFriction`), opposing
 *      motion. Physically μ ≥ μ′, so a contact grips harder than it slips: it can
 *      stay stuck under a larger drive than it feels once moving.
 *
 * When μ = μ′ this is exactly the original single-coefficient behaviour (the stick
 * threshold and the kinetic drop use the same value), so a stage that doesn't set a
 * separate static coefficient is bit-identical.
 *
 * `appliedAccel` is the net field acceleration into the surface (gravity plus
 * drag and any other field force); it sets the normal force (N/m = its component
 * into the surface), so on flat ground under gravity alone a sliding ball feels a
 * clean a = μ′g.
 */
/**
 * Offset from a body's centre to the point where a contact with outward unit
 * `normal` acts (used to place an FBD arrow's origin; display-only — translation-only
 * bodies feel no torque, so it never affects motion). A circle touches at its rim,
 * −r·n. A convex polygon touches along the face/vertex most in the −n direction; we
 * return the foot of the perpendicular from the centre onto that supporting line,
 * −support·n with support = the largest vertex extent along −n. That is the centre of
 * pressure for a symmetric resting block and a representative point on the contact
 * surface otherwise — so the normal/contact/friction arrows act at the contact, not
 * on the bounding circle. Bit-identical to −r·n for a shape-free ball.
 */
export function contactOffset(ball: Ball, normal: Vec2): Vec2 {
  if (!ball.shape || ball.shape.length < 3) return scale(normal, -ball.radius)
  let support = 0
  for (const v of ball.shape) {
    const ext = -dot(v, normal)
    if (ext > support) support = ext
  }
  return scale(normal, -support)
}

/**
 * Record (or augment) a contact's normal-support force on the free-body diagram.
 * Both contact passes feed this: the pre-move velocity pass cancels the inward
 * velocity (impulse m·Δv_n ⇒ force N = m·Δv_n/dt), and the post-move penetration
 * pass can absorb a much larger inward velocity on a fast or curved contact that
 * the pre-move pass barely touched (e.g. a ball racing through a concave arc — the
 * centripetal support is mostly the per-frame chord penetration). Without folding
 * that second contribution in, the FBD would show little or no normal force at
 * speed even though the ball is clearly being held. The force acts at the contact
 * point — the ball's surface opposite the outward normal. Merges into an existing
 * near-parallel normal entry (the same surface caught by both passes) so the
 * diagram shows a single arrow of the correct total magnitude, while a genuinely
 * different surface (a corner) keeps its own arrow.
 */
export function recordNormalForce(ball: Ball, normal: Vec2, magnitude: number): void {
  if (Math.abs(magnitude) < 1e-9) return
  const existing = ball.appliedForces.find((f) => {
    if (f.kind !== 'normal') return false
    const len = length(f.vector)
    return len > 1e-9 && dot(scale(f.vector, 1 / len), normal) > 0.99
  })
  if (existing) {
    existing.vector = add(existing.vector, scale(normal, magnitude))
    return
  }
  ball.appliedForces.push({
    kind: 'normal',
    vector: scale(normal, magnitude),
    at: contactOffset(ball, normal),
  })
}

/**
 * Outgoing normal speed (≥ 0, along the outward normal) for an energy-correct
 * bounce that stays consistent with the symplectic integrator the free flight uses.
 *
 * A plain reflection v_n → −e·v_n looks right but leaks energy at the hand-off
 * between the bounce and the flight. Semi-implicit (symplectic) Euler does not
 * conserve the true energy ½|v|² − a·x; it conserves a nearby *shadow* energy
 *   H̃ = ½|v|² − a·x + ½·dt·(a·v)
 * (the very quantity `resolveArcContacts` conserves on a curve). The apex a ball
 * returns to is governed by H̃, and a velocity reflection shifts H̃ by an O(dt·g·v)
 * term — so a perfectly elastic ball's apex drifts every bounce: *up* when the
 * reflected velocity carries an extra step of gravity (the classic "bouncing ball
 * gains energy", runaway at e ≥ 1, a non-decaying limit cycle at e ≈ 0.8–0.9),
 * *down* if naively over-corrected. Conserving the *true* energy at the bounce does
 * not fix it either, because the surrounding flight conserves H̃, not the true E.
 *
 * So we conserve H̃ across the bounce. Resolve along the contact normal n (the
 * tangential velocity is untouched — a frictionless normal impact). Taking the
 * surface as the origin, the shadow energy the ball *carried into the step* (its
 * conserved value, equal to g·[previous apex height]) is
 *   K = ½·u_n² + ½·dt·a_n·u_n − a_n·g0,
 * with u_n the *start-of-step* normal velocity (the current post-kick velocity minus
 * this step's kick, `vn − a_n·dt`), a_n = a·n the normal gravity, and g0 the
 * start-of-step normal gap to the surface. After the bounce the ball leaves at normal
 * speed s ≥ 0 and is placed `s·post` above the surface (`post` = time left in the
 * step after impact), so its outgoing shadow energy is
 *   H̃_out = ½·s² − a_n·(s·post) + ½·dt·a_n·s.
 * Requiring H̃_out = e²·K (rebound height scaled by e², i.e. |v_out| = e·|v_in| in
 * energy terms) gives the quadratic
 *   s² + a_n·(dt − 2·post)·s − 2·e²·K = 0,
 * whose unique non-negative root is returned. The `s·post` position term is *in* the
 * quadratic — omitting it (conserving H̃ only at the surface, then still lifting the
 * ball by s·post) re-injects g·s·post of energy every bounce. e = 1 ⇒ the apex is
 * preserved exactly step-to-step (no drift); e < 1 ⇒ it decays geometrically so the
 * bounce settles. K ≤ 0 (no inward shadow energy) ⇒ 0 (no rebound).
 */
export function reboundNormalSpeed(
  vn: number,
  normalAccel: number,
  startGap: number,
  post: number,
  e: number,
  dt: number,
): number {
  const uN = vn - normalAccel * dt // start-of-step normal velocity
  const K = 0.5 * uN * uN + 0.5 * dt * normalAccel * uN - normalAccel * startGap
  if (K <= 0) return 0
  const b = normalAccel * (dt - 2 * post) // linear coeff (includes the s·post lift)
  const disc = b * b + 8 * e * e * K
  return disc > 0 ? (-b + Math.sqrt(disc)) / 2 : 0
}

export function resolveContactVelocity(
  ball: Ball,
  normal: Vec2,
  penetration: number,
  appliedAccel: Vec2,
  staticFriction: number,
  kineticFriction: number,
  dt: number,
): void {
  // 1. Surface support / impact bounce. Cancel velocity going into the surface;
  //    if the inward speed is a genuine impact, reflect it with restitution.
  const vn = dot(ball.velocity, normal)
  if (vn < 0) {
    const e = restitutionFor(ball, -vn)
    if (e > 0) {
      // Genuine impact ⇒ bounce. This pre-move pass fires when the ball is already
      // touching at the step's start (within CONTACT_SKIN), so the impact is at t≈0
      // (start gap ≈ 0) and the whole step remains to rise (post = dt — the main loop
      // integrates the position right after this). Set the outgoing normal speed from
      // the shadow energy the ball carried in, so the bounce neither gains nor leaks
      // energy against the symplectic flight — see reboundNormalSpeed. Keep the
      // tangential component (frictionless normal hit).
      const s = reboundNormalSpeed(vn, dot(appliedAccel, normal), 0, dt, e, dt)
      ball.velocity = add(sub(ball.velocity, scale(normal, vn)), scale(normal, s))
      recordNormalForce(ball, normal, ((s - vn) * ball.mass) / dt)
    } else {
      // Resting/settling: absorb the inward velocity (the surface support) — but only
      // down to the speed that still SEATS the ball onto the surface this step. This
      // pass fires within CONTACT_SKIN, so the ball may still be a gap above the
      // surface (penetration < 0). Cancelling ALL inward velocity there freezes it
      // hovering that gap forever (every step re-absorbs the gravity it just gained),
      // leaving it floating up to CONTACT_SKIN (~0.02 m) above the true surface. That
      // is invisible on a flat floor but becomes a visible glitch where an exact
      // constraint tangent to the floor (a circular arc) later seats the ball down to
      // the real surface — the drop converts to a forward speed-up and a sideways
      // "suck" at the junction. So keep just enough inward velocity to close the gap
      // (≤ gap/dt); a settling ball reaches the true surface within a step or two
      // instead of floating. A ball already touching (penetration ≥ 0 ⇒ gap 0) still
      // has its inward velocity fully cancelled, exactly as before.
      const gapClose = Math.max(0, -penetration) / dt // inward speed that just closes the gap
      const newVn = -Math.min(-vn, gapClose) // descend at most the gap
      ball.velocity = add(ball.velocity, scale(normal, newVn - vn))
      recordNormalForce(ball, normal, ((newVn - vn) * ball.mass) / dt)
    }
  }

  // 2. Friction on the tangential component.
  const tangentVel = sub(ball.velocity, scale(normal, dot(ball.velocity, normal)))
  const speed = length(tangentVel)
  if (speed < 1e-9) {
    ball.frictionForce = vec(0, 0)
    ball.frictionRegime = 'static' // in contact, at rest
    return
  }

  const normalAccel = Math.max(0, -dot(appliedAccel, normal)) // = N/m
  const stickThreshold = staticFriction * normalAccel * dt // static grip can cancel this much speed

  if (speed <= stickThreshold) {
    // STATIC: the static grip holds the ball; remove all tangential velocity.
    ball.velocity = sub(ball.velocity, tangentVel)
    // Force that exactly balances the tangential drive: F = m·(Δv/dt).
    ball.frictionForce = scale(tangentVel, -ball.mass / dt)
    ball.frictionRegime = 'static'
  } else {
    // KINETIC: the contact has broken free and slides; remove μ′·N/m·dt of speed
    // opposing motion. Clamp at 0 so an (unphysical) μ′ > μ can't reverse the slide.
    const maxDrop = kineticFriction * normalAccel * dt
    const newSpeed = Math.max(speed - maxDrop, 0)
    const dir = scale(tangentVel, 1 / speed)
    ball.velocity = add(scale(normal, dot(ball.velocity, normal)), scale(dir, newSpeed))
    // Force from the actual speed removed (= m·μ′·N/m when unclamped), so the FBD is
    // right even in the clamped edge case.
    ball.frictionForce = scale(dir, (-ball.mass * (speed - newSpeed)) / dt)
    ball.frictionRegime = 'kinetic'
  }
  if (length(ball.frictionForce) > 1e-9) {
    // Friction acts at the same contact point as the normal support.
    ball.appliedForces.push({
      kind: 'friction',
      vector: { ...ball.frictionForce },
      at: contactOffset(ball, normal),
    })
  }
}

/**
 * Position-level correction, applied AFTER integration: push the ball out of any
 * overlap and reflect the inward normal velocity with restitution (the bounce on
 * impact). Uses the same impact threshold as `resolveContactVelocity` so a fast
 * ball that penetrated this frame bounces exactly like one the pre-move pass
 * caught — only above `RESTITUTION_SPEED_THRESHOLD`; a slow settling contact has
 * its inward normal velocity removed without a bounce. Resting/sliding balls
 * have ~zero penetration here, so this is usually a no-op for them.
 *
 * `appliedAccel` is the step's net field acceleration (gravity + …); it lets the
 * bounce conserve the integrator's shadow energy (so it neither gains energy nor
 * over-damps — see `reboundNormalSpeed`). Defaults to zero, so a caller that omits
 * it (and any field-free contact) keeps a plain reflection.
 */
export function resolvePenetration(
  ball: Ball,
  contact: Contact,
  dt: number,
  appliedAccel: Vec2 = ZERO,
): void {
  const { normal, penetration } = contact
  if (penetration <= 0) return

  ball.position = add(ball.position, scale(normal, penetration))

  const vn = dot(ball.velocity, normal)
  if (vn >= 0) return
  const e = restitutionFor(ball, -vn)
  if (e <= 0) {
    // Settle: absorb the inward velocity, no bounce (mirrors resolveContactVelocity).
    ball.velocity = sub(ball.velocity, scale(normal, vn))
    recordNormalForce(ball, normal, (-vn * ball.mass) / dt)
    return
  }

  // Genuine impact ⇒ bounce. The ball crossed the surface partway through the step:
  // moving at the post-kick normal speed |vn| it took `post = penetration / |vn|` to
  // sink this deep, and it started the step a gap `g0` above the surface. Set the
  // outgoing normal speed by conserving the symplectic integrator's shadow energy
  // (reboundNormalSpeed) instead of plainly reflecting vn — a plain reflection drifts
  // the rebound height every bounce (energy gain that runs away at e ≥ 1, a bounce
  // that never settles at e ≈ 0.8–0.9). Keep the tangential velocity (frictionless
  // normal impact), then advance the ball the post-bounce normal distance it should
  // have travelled in the remaining `post`, restoring the rebound *height* (not just
  // the speed) so the potential energy is right too.
  const g0 = -penetration - vn * dt // start-of-step gap to the surface (vn < 0 ⇒ > 0)
  const post = Math.min(penetration / -vn, dt) // time left in the step after impact
  const s = reboundNormalSpeed(vn, dot(appliedAccel, normal), g0, post, e, dt)
  ball.velocity = add(sub(ball.velocity, scale(normal, vn)), scale(normal, s))
  if (s > 0) ball.position = add(ball.position, scale(normal, s * post))
  recordNormalForce(ball, normal, ((s - vn) * ball.mass) / dt)
}

/** Skin (m) for catching a resting ball on an arc in the pre-step contact test. */
const ARC_CONTACT_SKIN = 0.02

/**
 * Arc constraint sub-stepping. The chord a ball travels in one step subtends an angle
 * Δφ = chord/(R−r) at the arc centre; the constraint is re-evaluated (fresh normal,
 * position re-seated, velocity re-aimed along the tangent) only as accurately as Δφ is
 * small. We split the step into `ceil(Δφ / ARC_SUBSTEP_ANGLE)` pieces (capped) so each
 * sub-step turns by at most ARC_SUBSTEP_ANGLE — the ball tracks the curve and leaves it
 * along the true tangent. A slow/gentle contact gives 1 (unchanged cost).
 */
const ARC_SUBSTEP_ANGLE = 0.04 // rad (~2.3°) max turn per sub-step
const ARC_MAX_SUBSTEPS = 16
/**
 * Contact-angle sine above which an arc contact is treated as an *impact* (bounces with
 * the ball's restitution) rather than a *slide* (redirected losslessly along the
 * tangent). A ball riding the surface meets it at ≤ ARC_SUBSTEP_ANGLE per sub-step (a
 * couple of degrees); a ball dropping ONTO the curve meets it far more steeply. ~17°.
 */
const ARC_IMPACT_SIN = 0.3

/**
 * One-sided arc-surface contacts, resolved as a smooth frictionless curve. A concave
 * arc keeps the ball *within* radius R−r of the arc centre; a convex arc keeps it
 * *outside* R+r (the mirror). Either way the surface can only push (never pull), so it
 * is a one-sided distance constraint.
 *
 * The resolve is energy-honest because a frictionless surface does no work: we walk the
 * step's chord in sub-steps small enough that the normal barely rotates within each
 * (ARC_SUBSTEP_ANGLE), and at every sub-step we (a) seat the ball back onto the surface
 * with a *radial position* fix — which is ⟂ to a sliding velocity, so it does no work
 * and merely stops the embedding accumulating — and (b) redirect the velocity ALONG THE
 * TANGENT while *preserving its speed*. Preserving speed is the crux: the normal force
 * only turns the velocity, it never changes |v| (gravity, applied earlier this step,
 * is what changes the speed). An earlier solve instead *removed* the radial component,
 * which drops ½v_n² of kinetic energy every step — a secular decay visible as the ball
 * losing height each swing — and left a residual radial bias, so it peeled off the arc
 * leaning instead of leaving straight along the tangent (e.g. vertically off a
 * quarter-pipe). A ball that meets the curve steeply and fast (dropping onto it, not
 * riding it) is instead bounced with restitution, like a wall — see ARC_IMPACT_SIN.
 *
 * Sub-steps iterate balls × arcs in fixed order for determinism. An arc-free world
 * never builds a snapshot, so it never calls this and other stages stay bit-identical.
 */
export function resolveArcContacts(
  world: World,
  dt: number,
  prePos: Map<string, Vec2> | null,
  fieldAccel: Map<string, Vec2> | null = null,
  preVel: Map<string, Vec2> | null = null,
): void {
  if (!prePos) return
  const arcs = world.statics.filter((s): s is Arc => s.type === 'arc')
  if (arcs.length === 0) return

  // Balls touching an arc this step + their pre-solve velocity, so the support force
  // can be read as the velocity change the constraint imparts (like rope tension).
  const touched = new Set<Ball>()
  const vBefore = new Map<string, Vec2>()

  for (const ball of world.balls) {
    if (ball.shape) continue // polygon bodies don't ride arcs yet (Phase 3)
    const P0 = prePos.get(ball.id) ?? ball.position
    // Which arcs is the ball in contact with (probed at the start-of-step geometry,
    // matching circleVsArc's normal / span gate / behind-the-surface cap)?
    const hit = arcs.filter((a) => circleVsArc({ ...ball, position: P0 }, a, ARC_CONTACT_SKIN))
    if (hit.length === 0) continue
    touched.add(ball)
    vBefore.set(ball.id, clone(ball.velocity))

    // SUB-STEP the constraint along this step's chord to fix the DIRECTION. On a tight
    // curve at speed the surface normal rotates a lot within one step (Δφ = chord/(R−r));
    // evaluating the contact once would aim the velocity at a stale tangent (the ball
    // exits a quarter-pipe leaning, not vertical). Re-walking the chord from P0 in `sub`
    // pieces, re-probing the normal each piece, keeps Δφ_sub small so the ball tracks the
    // curve and leaves along the true tangent. `sub` scales with the turn angle (1 for a
    // gentle/slow contact ⇒ same cost as before).
    const chord = length(sub(ball.position, P0))
    const minR = Math.min(...hit.map((a) => Math.max(a.radius - ball.radius, 0.05)))
    const sub_ = Math.min(Math.max(Math.ceil(chord / minR / ARC_SUBSTEP_ANGLE), 1), ARC_MAX_SUBSTEPS)
    const h = dt / sub_
    const accel = fieldAccel?.get(ball.id) ?? ZERO
    const vStart = preVel?.get(ball.id) ?? sub(ball.velocity, scale(accel, dt)) // start-of-step v
    let impacted = false
    ball.position = clone(P0)
    for (let s = 0; s < sub_; s++) {
      ball.position = add(ball.position, scale(ball.velocity, h)) // drift along the chord
      for (const arc of hit) {
        const c = circleVsArc(ball, arc, ARC_CONTACT_SKIN)
        if (!c) continue
        // (a) Seat back onto the surface (radial position fix). For a sliding ball this
        // is ⟂ to the velocity ⇒ does no work, and it keeps the embedding from
        // accumulating — so the ball never pokes through to a tangent wall.
        if (c.penetration > 0) ball.position = add(ball.position, scale(c.normal, c.penetration))
        const vn = dot(ball.velocity, c.normal) // along the push-out normal
        if (vn >= 0) continue // already leaving the surface — nothing to resolve
        const into = -vn // speed going into the solid
        const speed = length(ball.velocity)
        const vt = sub(ball.velocity, scale(c.normal, vn)) // tangential component
        const vtLen = length(vt)
        if (into > RESTITUTION_SPEED_THRESHOLD && into > ARC_IMPACT_SIN * speed) {
          // A genuine landing on the curve (steep + fast): bounce like a wall face.
          ball.velocity = sub(ball.velocity, scale(c.normal, (1 + ball.restitution) * vn))
          impacted = true
        } else if (vtLen > 1e-9) {
          // (b) Riding the surface: redirect the velocity ALONG THE TANGENT (the
          // magnitude is fixed by energy just below; the redirect only sets direction).
          ball.velocity = scale(vt, speed / vtLen)
        } else {
          ball.velocity = vt // degenerate near-radial slow contact: drop normal part
        }
      }
    }

    // Fix the SPEED by energy, keeping the tangent direction the walk produced. A
    // frictionless curve does no work, so the ball must keep its mechanical energy as it
    // rides the arc. Crucially we conserve the *same* energy the surrounding semi-implicit
    // (symplectic) Euler integrator conserves — the shadow energy
    //   H̃ = ½|v|² − a·x + ½·dt·(a·v)
    // — not the naïve ½|v|² − a·x. Conserving the naïve energy on the arc while the flat
    // walls/floor conserve H̃ leaks a little at every hand-off (the ½·dt·(a·v) term swings
    // with the vertical speed), which is the slow height loss the player sees. With v_end =
    // s·û (û the tangent unit), H̃_end = H̃_start(start-of-step v, P0) is a quadratic in s;
    // its positive root is the energy-correct exit speed. Because vStart and P0 are genuine
    // start-of-step values, H̃ is then conserved exactly step to step (no drift). Skipped on
    // a bounce — an impact dissipates through restitution, it is not a frictionless coast.
    const uLen = length(ball.velocity)
    if (!impacted && uLen > 1e-9) {
      const u = scale(ball.velocity, 1 / uLen) // tangent unit
      // H̃_start + a·C, gathered: ½|vStart|² + a·(C−P0) + ½·dt·(a·vStart).
      const k = dot(vStart, vStart) / 2 + dot(accel, sub(ball.position, P0)) + (dt / 2) * dot(accel, vStart)
      const b = dt * dot(accel, u) // shadow-term coefficient
      const disc = b * b + 8 * k
      const s = disc > 0 ? (-b + Math.sqrt(disc)) / 2 : 0 // positive root, or stalled at a high point
      ball.velocity = scale(u, Math.max(s, 0))
    }
  }
  if (touched.size === 0) return

  // Fold the support into the acceleration scope and record it on the FBD, exactly
  // as resolveRopes does for tension, so a = F_net/m holds with the recorded force.
  for (const ball of touched) {
    const dv = sub(ball.velocity, vBefore.get(ball.id) ?? ball.velocity)
    ball.acceleration = add(ball.acceleration, scale(dv, 1 / dt))
    const speed = length(dv)
    if (speed > 1e-9) recordNormalForce(ball, scale(dv, 1 / speed), (speed * ball.mass) / dt)
  }
}

/**
 * Restitution for a *pair* of colliding bodies. Restitution is a property of the
 * contact, not of one body, so we combine the two coefficients. We use the
 * **average** — symmetric (order-independent) and intuitive (a soft ball meeting
 * a hard one bounces somewhere in between). `Math.min` (the softer body wins) and
 * `√(e₁·e₂)` are common alternatives; the average is the simplest that lets both
 * bodies contribute and reads naturally in a teaching context.
 */
export function combineRestitution(a: number, b: number): number {
  return (a + b) / 2
}

/**
 * Friction for a *pair* of surfaces in contact. Friction is a property of the
 * contact, not of one body, so we combine the two coefficients with the
 * **geometric mean** √(μ_a·μ_b) — the standard physics-engine mixing rule (Box2D,
 * Bullet, PhysX). It is symmetric (order-independent), returns μ when both sides
 * are equal, and — crucially — is **zero whenever either surface is frictionless**
 * (a body on ice slides no matter how grippy it is), which the average ½(a+b) would
 * not give. Each input is the body's own μ (`Ball.friction`) or, when unset, the
 * scene-wide `params.friction`; callers pass the scene value as the fallback.
 */
export function combineFriction(a: number, b: number): number {
  return Math.sqrt(a * b)
}

/**
 * Detect overlap between two balls. `normal` points from `a` toward `b` (the
 * push-apart / impulse direction for `b`); `penetration` > 0 is the overlap
 * depth. Returns null when they are not touching. When the centers coincide an
 * arbitrary but fixed normal (+x) keeps the result deterministic.
 */
export function circleVsCircle(a: Ball, b: Ball, skin = 0): Contact | null {
  const d = sub(b.position, a.position)
  const dist = length(d)
  const sum = a.radius + b.radius
  if (dist > sum + skin) return null // `skin` keeps a resting near-contact (penetration < 0)
  const normal = dist > 1e-9 ? scale(d, 1 / dist) : vec(1, 0)
  return { normal, penetration: sum - dist }
}

/** How far (m) a body–body contact/friction arrow's application point is nudged from
 *  the shared contact point toward its own body, so the equal-and-opposite pair reads
 *  as two distinct arrows rather than overlapping at one point. Display-only. */
const CONTACT_AT_NUDGE = 0.01

/**
 * Resolve a ball–ball contact: a momentum-conserving normal impulse plus an
 * inverse-mass-weighted position correction (the heavier ball moves less). The
 * restitution gate mirrors the wall rule — only a genuine impact (approach speed
 * past `RESTITUTION_SPEED_THRESHOLD`) bounces; a slower contact is absorbed, so
 * balls settling against each other do not jitter. `normal` points a→b (from
 * `circleVsCircle`).
 *
 * The scalar impulse j = -(1+e)·v_rel / (1/mₐ + 1/m_b), applied as ∓j·n to the
 * two bodies, conserves total momentum exactly (equal and opposite impulses) and
 * gives equal-mass elastic bodies the textbook velocity exchange. `dt` is used
 * only to express the impulse as an average contact force for the free-body
 * diagram (F = ±j·n/dt); it does not affect the motion.
 */
export function resolveBallPair(
  a: Ball,
  b: Ball,
  normal: Vec2,
  penetration: number,
  dt: number,
  staticFriction: number = 0,
  kineticFriction: number = staticFriction,
): void {
  const invA = 1 / a.mass
  const invB = 1 / b.mass
  const invSum = invA + invB

  // Position correction: separate along the normal, weighted by inverse mass.
  if (penetration > 0) {
    const corr = scale(normal, penetration / invSum)
    a.position = sub(a.position, scale(corr, invA))
    b.position = add(b.position, scale(corr, invB))
  }

  // Relative normal velocity of b w.r.t. a; negative ⇒ the balls are approaching.
  const rel = dot(sub(b.velocity, a.velocity), normal)
  if (rel >= 0) return // separating or grazing — leave velocities untouched

  const e = -rel > RESTITUTION_SPEED_THRESHOLD ? combineRestitution(a.restitution, b.restitution) : 0
  const j = (-(1 + e) * rel) / invSum
  a.velocity = sub(a.velocity, scale(normal, j * invA))
  b.velocity = add(b.velocity, scale(normal, j * invB))

  // Fold a *sustained* contact (a resting/pushing pair, e = 0) into the displayed
  // acceleration so a = F_net/m holds — the acceleration then points along the net
  // free-body force, including this contact (e.g. a ball pushing a block, or a body
  // resting on another). This mirrors how rope/arc support forces are folded in. A
  // genuine *impact* (e > 0) is a brief collision impulse, kept out of the
  // acceleration (read from the momentum scope) so it doesn't spike the curve. The
  // motion is unaffected either way — acceleration is display-only.
  if (e === 0) {
    a.acceleration = sub(a.acceleration, scale(normal, (j * invA) / dt))
    b.acceleration = add(b.acceleration, scale(normal, (j * invB) / dt))
  }

  // Record the contact force on each body for the free-body diagram (equal and
  // opposite): force = impulse/dt = ∓j·n/dt. `j ≥ 0`, so a is pushed along −n and b
  // along +n. Both arrows act at the shared contact point: for two circles that is
  // each body's own rim (±r·n, kept exact); when a polygon is involved it is the true
  // contact point (which slides along a face as the other body moves over it), nudged
  // a touch toward each body (a along −n, b along +n) so the equal-and-opposite pair
  // reads as two arrows — one clearly belonging to each body — instead of overlapping
  // at a single point.
  const aShaped = !!a.shape && a.shape.length >= 3
  const bShaped = !!b.shape && b.shape.length >= 3
  let atA: Vec2
  let atB: Vec2
  if (!aShaped && !bShaped) {
    atA = scale(normal, a.radius)
    atB = scale(normal, -b.radius)
  } else {
    const cp = contactPoint(a, b, normal)
    atA = sub(add(cp, scale(normal, -CONTACT_AT_NUDGE)), a.position)
    atB = sub(add(cp, scale(normal, CONTACT_AT_NUDGE)), b.position)
  }
  a.appliedForces.push({ kind: 'contact', vector: scale(normal, -j / dt), at: atA })
  b.appliedForces.push({ kind: 'contact', vector: scale(normal, j / dt), at: atB })

  // Coulomb friction along the contact tangent — applied only when a polygon body
  // is involved (the surface μ come from `combineFriction`). Two circles never get
  // tangential friction, so circle-only stages stay bit-identical (and a no-rotation
  // circle can't transmit a surface grip anyway). The friction impulse opposes the
  // bodies' relative sliding: if the impulse needed to fully cancel the slide is
  // within the STATIC budget (μ·j) the slide is cancelled (static stick); otherwise
  // the bodies keep sliding under the KINETIC impulse (μ′·j). μ = μ′ reproduces the
  // original single-coefficient clamp exactly.
  if ((aShaped || bShaped) && staticFriction > 0 && j > 0) {
    const relV = sub(b.velocity, a.velocity) // b relative to a, after the normal impulse
    const vt = sub(relV, scale(normal, dot(relV, normal))) // tangential component
    const tSpeed = length(vt)
    if (tSpeed > 1e-9) {
      const t = scale(vt, 1 / tSpeed) // unit tangent: the direction b slides over a
      const stickImpulse = tSpeed / invSum // impulse that would fully cancel the slide
      const jt = stickImpulse <= staticFriction * j ? stickImpulse : kineticFriction * j
      a.velocity = add(a.velocity, scale(t, jt * invA))
      b.velocity = sub(b.velocity, scale(t, jt * invB))
      // Display only: a sustained contact's friction folds into the acceleration
      // (so a = F_net/m), mirroring the normal force; a brief impact (e > 0) does not.
      if (e === 0) {
        a.acceleration = add(a.acceleration, scale(t, (jt * invA) / dt))
        b.acceleration = sub(b.acceleration, scale(t, (jt * invB) / dt))
      }
      a.appliedForces.push({ kind: 'friction', vector: scale(t, jt / dt), at: atA })
      b.appliedForces.push({ kind: 'friction', vector: scale(t, -jt / dt), at: atB })
    }
  }
}

/** Merge a contact force into the ball's existing near-parallel 'contact' arrow (so
 *  the settle pass's added support grows the same arrow rather than stacking a second
 *  one), or push a new arrow at `at` if none matches. Like `recordNormalForce` but for
 *  the body–body contact kind. */
function recordContactForce(ball: Ball, vector: Vec2, at: Vec2): void {
  const len = length(vector)
  if (len < 1e-9) return
  const dir = scale(vector, 1 / len)
  const existing = ball.appliedForces.find((f) => {
    if (f.kind !== 'contact') return false
    const l = length(f.vector)
    return l > 1e-9 && dot(scale(f.vector, 1 / l), dir) > 0.99
  })
  if (existing) {
    existing.vector = add(existing.vector, vector)
    return
  }
  ball.appliedForces.push({ kind: 'contact', vector: { ...vector }, at })
}

/**
 * One settle sweep of a body↔static resting contact: cancel the body's *inward* normal
 * velocity (no restitution, no friction) and fold the support it implies into the
 * acceleration and the normal-force FBD entry. Velocity-only stabiliser run a few times
 * after the body–body pass so a floor's support propagates up a stack (see `step`); the
 * support added here is what makes a stacked body's vertical forces balance (FBD + a =
 * F_net/m), not just its velocity. Outward (separating) velocity is left untouched. */
export function settleStaticContact(ball: Ball, normal: Vec2, dt: number): void {
  const vn = dot(ball.velocity, normal)
  if (vn >= 0) return // separating / resting — nothing inward to cancel
  ball.velocity = sub(ball.velocity, scale(normal, vn)) // remove the inward component
  ball.acceleration = add(ball.acceleration, scale(normal, -vn / dt)) // sustained support
  recordNormalForce(ball, normal, (-vn * ball.mass) / dt)
}

/**
 * One settle sweep of a body↔body resting contact: equalise the *inward* relative
 * normal velocity (momentum-conserving, no restitution/friction) and fold the support
 * into both bodies' acceleration and contact-force FBD arrows. Mirrors
 * `resolveBallPair`'s e = 0 handling, normal-only — accumulating across sweeps gives
 * each body its full support so a settled stack's vertical forces balance. */
export function settleBodyPair(a: Ball, b: Ball, normal: Vec2, dt: number): void {
  const rel = dot(sub(b.velocity, a.velocity), normal)
  if (rel >= 0) return // separating — nothing to cancel
  const invA = 1 / a.mass
  const invB = 1 / b.mass
  const jn = -rel / (invA + invB)
  a.velocity = sub(a.velocity, scale(normal, jn * invA))
  b.velocity = add(b.velocity, scale(normal, jn * invB))
  a.acceleration = sub(a.acceleration, scale(normal, (jn * invA) / dt))
  b.acceleration = add(b.acceleration, scale(normal, (jn * invB) / dt))
  const cp = contactPoint(a, b, normal)
  recordContactForce(a, scale(normal, -jn / dt), sub(add(cp, scale(normal, -CONTACT_AT_NUDGE)), a.position))
  recordContactForce(b, scale(normal, jn / dt), sub(add(cp, scale(normal, CONTACT_AT_NUDGE)), b.position))
}

/**
 * Number of Gauss–Seidel sweeps over the rope set per step, for each of the
 * velocity and position passes. A small fixed count (no convergence early-exit)
 * keeps it deterministic; a single rope satisfies in one sweep (later sweeps are
 * no-ops), and coupled ropes (sharing a ball, or an Atwood-style chain) settle in
 * a handful.
 */
export const ROPE_ITERATIONS = 4

/**
 * Baumgarte position-error feedback for the rope's velocity constraint: each taut
 * step the solver aims the radial velocity at −β·C/dt, folding a fraction β of the
 * length error C back through the velocity (with the *matching* position move
 * Δx = Δv·dt, so position and velocity stay consistent). β = 0.2 keeps the residual
 * stretch tiny (≈0.4% of L) while conserving a pendulum's energy — larger β
 * corrects faster but pumps energy in, smaller β leaves the rope visibly stretchy.
 * Gross length errors are not fed through velocity here (that would inject a huge
 * impulse); the rest-snap below handles those losslessly.
 */
export const ROPE_BAUMGARTE = 0.2

/**
 * Rest-snap thresholds. An inextensible rope cannot physically have its bob placed
 * *farther* than its length, yet a stage may author exactly that (e.g. a pendulum
 * bob at a fixed point with a shorter rope chosen by the player). The only honest
 * resolution is to place the bob onto its arc — and because the bob is essentially
 * at rest there, moving it changes no kinetic energy (and, released from the same
 * height, no potential energy either). The snap fires only for a grossly
 * over-stretched (`> ROPE_SNAP_C`) endpoint that is nearly at rest
 * (`|v| < ROPE_REST_SPEED`), so it never touches a swinging rope (whose tiny
 * per-step stretch the Baumgarte velocity solver handles, conserving energy).
 */
export const ROPE_REST_SPEED = 0.5
export const ROPE_SNAP_C = 0.1

/**
 * Resolve every rope's inextensibility as a **velocity-level constraint** solved at
 * the start-of-step geometry (Box2D-style), iterated Gauss–Seidel over the ropes.
 * The constraint is **tension-only**: a rope pulls its endpoints together but never
 * pushes them apart, and a slack rope (separation < length) does nothing — so a
 * tethered ball swings, falls freely, or hangs as the geometry dictates, exactly
 * like a real string rather than a rigid rod.
 *
 * Why solve at the pre-step geometry: an ideal rope does no work, so the only
 * energy-honest thing it may remove is the radial velocity gravity injects each
 * step (⟂ to the swing). Removing it against the start-of-step normal — before the
 * position overshoots — with the *matching* position correction Δx = Δv·dt keeps a
 * pendulum's energy bounded (no secular drift). `prePos` carries each ball's
 * start-of-step position for this. A separate post-integration position projection
 * was tried and bled energy: its radial move is inconsistent with the (tangential)
 * velocity, so it dissipates a little every swing.
 *
 * Before the solver, an over-stretched bob at rest is snapped onto its arc (see
 * ROPE_SNAP_C) — losslessly, since it isn't moving — so the solver never converts a
 * gross length error into a large velocity. The tension (the velocity change the
 * solver imparted, m·Δv/dt) is recorded on each endpoint ball for the free-body
 * diagram and folded into its acceleration (tension is a sustained force, not a
 * collision impulse), and a rope whose tension exceeds `breakTension` snaps
 * (latched in `rope.broken`).
 */
/**
 * A direct tether's bound on how far a ball's *centre* may sit from its other
 * endpoint. The constraint origin is the other endpoint (a fixed anchor or another
 * ball's current position) shifted by this ball's attach offset (`at`), so the rope
 * length is honoured at the attach point, not the centroid. A tension-only rope
 * confines the centre to the disk |centre − origin| ≤ `radius`; a rigid rod pins it
 * to the circle |centre − origin| = `radius`.
 */
export interface TetherConstraint {
  origin: Vec2
  radius: number
  rigid: boolean
}

/**
 * The direct-tether constraints that bound where `ballId`'s centre may be placed:
 * every rope / rigid rod that ties this ball straight to a fixed anchor or another
 * ball. Pulley ropes (whose constraint is on the *total path length*, not a single
 * segment) and ropes that only use this ball as a pulley are skipped — their
 * reachable region isn't a simple disk/circle. Pure geometry over the current world,
 * used to confine initial-position editing to feasible placements and to draw the
 * reachable region. Empty ⇒ the ball is free to place anywhere.
 */
export function tetherConstraints(world: World, ballId: string): TetherConstraint[] {
  const ropes = world.ropes
  if (!ropes || ropes.length === 0) return []
  const byId = new Map(world.balls.map((b) => [b.id, b]))
  const out: TetherConstraint[] = []
  for (const rope of ropes) {
    if (rope.broken) continue
    if (rope.pulleys && rope.pulleys.length > 0) continue // path-length: not a simple disk
    // This ball must be a *direct* endpoint; the other end gives the origin.
    let other: SpringEnd
    let myAt: Vec2 | undefined
    if ('body' in rope.a && rope.a.body === ballId) {
      other = rope.b
      myAt = rope.a.at
    } else if ('body' in rope.b && rope.b.body === ballId) {
      other = rope.a
      myAt = rope.b.at
    } else continue
    const end = endpointState(other, byId)
    if (!end) continue
    out.push({
      origin: myAt ? sub(end.pos, myAt) : end.pos,
      radius: rope.length,
      rigid: !!rope.rigid,
    })
  }
  return out
}

/**
 * Project a desired ball centre onto the feasible set of every tether on `ballId`
 * (see `tetherConstraints`): a rope clamps the centre back onto its disk boundary,
 * a rigid rod snaps it onto its circle. With several tethers the projections are
 * applied in turn (best effort — the exact intersection isn't solved). No tethers ⇒
 * the point is returned unchanged.
 */
export function constrainToTethers(world: World, ballId: string, centre: Vec2): Vec2 {
  let p = centre
  for (const t of tetherConstraints(world, ballId)) {
    const d = sub(p, t.origin)
    const len = length(d)
    if (t.rigid) {
      // Fixed-length joint: pin the centre to the circle of radius `radius`.
      p = len < 1e-9 ? add(t.origin, vec(t.radius, 0)) : add(t.origin, scale(d, t.radius / len))
    } else if (len > t.radius) {
      // Tension-only rope: pull the centre back onto the reachable disk's edge.
      p = add(t.origin, scale(d, t.radius / len))
    }
  }
  return p
}

export function resolveRopes(world: World, dt: number, prePos: Map<string, Vec2> | null): void {
  const ropes = world.ropes
  if (!ropes || ropes.length === 0 || !prePos) return
  const byId = new Map(world.balls.map((b) => [b.id, b]))

  // An endpoint at its start-of-step geometry: a ball with its snapshot position,
  // or a fixed anchor. The constraint normal/length error are taken here.
  const preOf = (end: SpringEnd): RopeNode | null => {
    if ('anchor' in end) return { pos: end.anchor, ball: null }
    const ball = byId.get(end.body)
    if (!ball) return null
    const base = prePos.get(ball.id) ?? ball.position
    return { pos: end.at ? add(base, end.at) : base, ball }
  }

  // Every ball a (live) rope touches: both endpoints plus any *movable* pulley
  // (a ball acting as a pulley that carries the load — see RopePoint).
  const ballsOf = (rope: Rope): Ball[] => {
    const out: Ball[] = []
    for (const end of [rope.a, rope.b]) if ('body' in end) {
      const b = byId.get(end.body)
      if (b) out.push(b)
    }
    for (const p of rope.pulleys ?? []) if (isMovablePulley(p)) {
      const b = byId.get(p.body)
      if (b) out.push(b)
    }
    return out
  }

  // Snapshot the balls a (live) rope touches and their pre-solve velocity, so the
  // tension can be read as the velocity change the constraint imparts.
  const roped = new Set<Ball>()
  const vBefore = new Map<string, Vec2>()
  for (const rope of ropes) {
    if (rope.broken) continue
    for (const ball of ballsOf(rope)) {
      if (!roped.has(ball)) {
        roped.add(ball)
        vBefore.set(ball.id, clone(ball.velocity))
      }
    }
  }
  if (roped.size === 0) return

  // Rest-snap: place a grossly over-stretched, at-rest bob onto its arc (lossless),
  // updating both its live position and its start-of-step snapshot so the solver
  // sees a taut rope rather than a gross error. Only the anchor–ball case (one
  // movable end) and only when essentially at rest — never a swinging rope.
  for (const rope of ropes) {
    if (rope.broken) continue
    if (rope.pulleys && rope.pulleys.length > 0) continue // pulley ropes: arc geometry n/a
    const a = endpointState(rope.a, byId)
    const b = endpointState(rope.b, byId)
    if (!a || !b) continue
    // The movable (ball) end of an anchor–ball rope, and the fixed end it hangs from.
    const moving = !a.ball ? b : !b.ball ? a : null // the ball end's resolved state
    const fixed = !a.ball ? a.pos : !b.ball ? b.pos : null
    if (!moving || !moving.ball || !fixed) continue
    const ball = moving.ball
    if (length(ball.velocity) > ROPE_REST_SPEED) continue
    const d = sub(moving.pos, fixed) // attach point − anchor (attach point may be offset)
    const len = length(d)
    if (len < 1e-9 || len - rope.length <= ROPE_SNAP_C) continue // not grossly over-stretched
    const onArc = add(fixed, scale(d, rope.length / len)) // where the attach point should sit
    const newCentre = add(onArc, sub(ball.position, moving.pos)) // back out the attach offset
    ball.position = clone(newCentre)
    prePos.set(ball.id, clone(newCentre)) // the solver reads the snapped start-of-step geometry
  }

  // Per-rope impulse this rope imparted to each ball it touches, accumulated across
  // the Gauss–Seidel iterations. The FBD tension force is each rope's *own* impulse /
  // dt — not the ball's total velocity change, which (for a ball shared by several
  // ropes/rods, e.g. a rigid double pendulum's middle joint) sums every constraint
  // and would point off-axis. For a ball on a single rope it equals m·Δv exactly, so
  // single-rope results are unchanged.
  const ropeImpulse = new Map<Rope, Map<Ball, Vec2>>()
  for (const rope of ropes) if (!rope.broken) ropeImpulse.set(rope, new Map())

  // Velocity constraint + matching position correction, Gauss–Seidel over the ropes.
  // A rope routed over fixed pulleys constrains its *total path length* instead of a
  // single segment; otherwise the two solvers share the same tension-only, energy-
  // conserving structure.
  for (let iter = 0; iter < ROPE_ITERATIONS; iter++) {
    for (const rope of ropes) {
      if (rope.broken) continue
      const A = preOf(rope.a)
      const B = preOf(rope.b)
      if (!A || !B) continue
      const acc = ropeImpulse.get(rope)
      if (rope.pulleys && rope.pulleys.length > 0) {
        if (rope.pulleys.some(isMovablePulley)) {
          // A path with a movable (ball) pulley: solve the whole multi-node path.
          const path = ropePathNodes(A, B, rope.pulleys, byId, prePos)
          if (path) solveRopePath(path, rope.length, dt, acc)
        } else {
          // All fixed pulleys → the original (bit-identical) Atwood solver.
          solvePulley(A, B, rope.pulleys.filter(isFixedPulley), rope.length, dt, acc)
        }
      } else solveRope(A, B, rope.length, dt, rope.rigid, acc)
    }
  }

  // Fold the rope's velocity change into the acceleration scope. Tension is a
  // *sustained* constraint force (like the normal force), not an instantaneous
  // collision impulse, so — unlike the ball–ball pass, which is deliberately left
  // out of the acceleration — it belongs in the acceleration the player sees.
  // Acceleration was recorded as (v − vStart)/dt before this pass; adding the
  // rope's Δv/dt makes it the full net acceleration, so a = F_net/m holds (the FBD
  // net force includes the tension recorded below). vBefore is post-ball-pair, so
  // only the rope's contribution is added (the collision impulse stays out).
  for (const ball of roped) {
    const dv = sub(ball.velocity, vBefore.get(ball.id) ?? ball.velocity)
    ball.acceleration = add(ball.acceleration, scale(dv, 1 / dt))
  }

  // Tension force on each endpoint = *this rope's* impulse on that ball / dt, summed
  // over the iterations above (`ropeImpulse`). This is the average force the rope
  // itself applied — equal and opposite at the two ends and directed along the rope —
  // so a ball tied by several ropes shows one correctly-aimed arrow per rope rather
  // than every arrow pointing along their resultant. Pull-only: a ball this rope
  // imparted no impulse to (slack / clamped) records no tension.
  for (const rope of ropes) {
    if (rope.broken) continue
    const A = endpointState(rope.a, byId)
    const B = endpointState(rope.b, byId)
    if (!A || !B) continue
    const acc = ropeImpulse.get(rope)

    const forceA = A.ball ? scale(acc?.get(A.ball) ?? ZERO, 1 / dt) : null
    const forceB = B.ball ? scale(acc?.get(B.ball) ?? ZERO, 1 / dt) : null
    const T = Math.max(forceA ? length(forceA) : 0, forceB ? length(forceB) : 0)
    if (T <= 1e-9) continue // slack / clamped this step — no tension

    if (rope.breakTension != null && T > rope.breakTension) rope.broken = true
    // Attachment direction on each ball — where the rope leaves it: toward the
    // other endpoint for a direct rope, or toward its nearest pulley for a routed
    // one. The force vector is the actual impulse (m·Δv/dt); this only places the
    // arrow's origin on the ball's perimeter.
    const dir = ropeAttachDirs(rope, A.pos, B.pos, byId)
    // Arrow origin: the explicit attach offset (vertex/edge tie) if set, else the
    // ball's perimeter in the rope's leaving direction.
    if (A.ball && forceA) {
      const at = 'body' in rope.a && rope.a.at ? rope.a.at : scale(dir.a, A.ball.radius)
      A.ball.appliedForces.push({ kind: 'tension', vector: forceA, at })
    }
    if (B.ball && forceB) {
      const at = 'body' in rope.b && rope.b.at ? rope.b.at : scale(dir.b, B.ball.radius)
      B.ball.appliedForces.push({ kind: 'tension', vector: forceB, at })
    }
  }

  // Tension on a *movable* pulley ball (the load it carries). Its two strands both
  // pull it, so the net rope force — the velocity change the constraint imparted,
  // m·Δv/dt — is ≈2× the rope tension: the mechanical advantage. Recorded as the
  // net at the ball centre so the free-body net force matches the folded
  // acceleration (a = F_net/m). One arrow per ball (a ball used as a pulley by
  // several ropes is recorded once).
  const recorded = new Set<Ball>()
  for (const rope of ropes) {
    if (rope.broken || !rope.pulleys) continue
    for (const p of rope.pulleys) {
      if (!isMovablePulley(p)) continue
      const ball = byId.get(p.body)
      if (!ball || recorded.has(ball)) continue
      recorded.add(ball)
      const force = scale(sub(ball.velocity, vBefore.get(ball.id) ?? ball.velocity), ball.mass / dt)
      if (length(force) <= 1e-9) continue
      ball.appliedForces.push({ kind: 'tension', vector: force })
    }
  }
}

type RopeNode = { pos: Vec2; ball: Ball | null }

/** Accumulate the impulse `imp` (= m·Δv) a rope imparted to `ball` into `acc`, so the
 *  FBD can read each rope's own contribution to a shared ball (see `resolveRopes`). */
function addImpulse(acc: Map<Ball, Vec2> | undefined, ball: Ball | null, imp: Vec2): void {
  if (!acc || !ball) return
  acc.set(ball, add(acc.get(ball) ?? ZERO, imp))
}

/**
 * One taut-rope velocity constraint at the start-of-step geometry (`pos`), with the
 * matching position correction. When the endpoints are farther apart than `L`,
 * drive the radial relative velocity to the Baumgarte target −β·C/dt (removing the
 * radial velocity gravity injected and folding a little of the length error C
 * back), inverse-mass weighted, and apply Δx = Δv·dt so position stays consistent.
 *
 * **Tension-only** on two levels: a rope shorter than its endpoints' separation
 * (C ≤ 0) is slack and does nothing, and even when taut the impulse is clamped to
 * *pulling* (jv ≤ 0) — the rope never pushes its endpoints apart. So when the bob
 * has risen above the anchor and gravity is shortening the rope (the endpoints are
 * already closing), nothing is removed and the bob falls freely, like a real string
 * rather than a rigid rod. Anchors (invMass 0) don't move.
 *
 * **Rigid rod** (`rigid` = true, a fixed-length joint): both gates are lifted, making
 * this a *bidirectional* length-equality constraint. It engages whether the endpoints
 * are too far apart (C > 0, like the rope) *or* too close (C < 0), and the impulse is
 * left unclamped so it can push the ends apart as well as pull them together — the
 * connector holds its length exactly and never sags. Everything else (Baumgarte
 * stabilisation, the matching Δx = Δv·dt position correction, the inverse-mass split,
 * the energy-closed structure) is shared with the rope, so a rod is just a rope with
 * its slack/push-only behaviour removed.
 */
function solveRope(A: RopeNode, B: RopeNode, L: number, dt: number, rigid = false, acc?: Map<Ball, Vec2>): void {
  const invA = A.ball ? 1 / A.ball.mass : 0
  const invB = B.ball ? 1 / B.ball.mass : 0
  const invSum = invA + invB
  if (invSum === 0) return // anchor–anchor: nothing can move

  const d = sub(B.pos, A.pos)
  const len = length(d)
  if (len < 1e-9) return // coincident endpoints: direction undefined
  const C = len - L
  // Slack only when *shorter* than the rest length (C < 0). At exactly the rest length
  // (C == 0) the rope is taut and must stay active: the tension-only clamp below (jv ≤ 0)
  // then pulls if the ends are separating and does nothing if they are closing. Excluding
  // C == 0 here (the old `C <= 0`) switched the constraint *off* for a frame at a static
  // equilibrium — where a converged taut rope sits exactly at rest length — letting the
  // net field force fling the bob outward (a one-frame anti-tension accel + T→0), then a
  // tension spike to yank it back: a periodic pulse on an otherwise still, balanced body.
  if (!rigid && C < 0) return // rope: slack → no constraint. rod: also resists compression.
  const n = scale(d, 1 / len) // unit A → B

  const vA = A.ball ? A.ball.velocity : ZERO
  const vB = B.ball ? B.ball.velocity : ZERO
  const rel = dot(sub(vB, vA), n) // radial relative velocity (>0 ⇒ separating)
  const target = -(ROPE_BAUMGARTE * C) / dt // drive the length error C back toward 0
  // A rope is tension-only: clamp jv ≤ 0 so it can only pull the ends together (jv > 0
  // would push them apart, which a string can't, and happens when they are already
  // closing faster than the target). A rigid rod transmits compression too, so its
  // impulse is left unclamped — it pushes the ends back apart when the rod is short.
  const raw = (target - rel) / invSum
  const jv = rigid ? raw : Math.min(raw, 0)
  if (jv === 0) return // rope closing (or already satisfied) → nothing to apply

  // Velocity, and the matching position correction Δx = Δv·dt (so position and
  // velocity stay consistent — this is what avoids the energy-leaking snap-back).
  if (A.ball) {
    A.ball.velocity = sub(A.ball.velocity, scale(n, jv * invA))
    A.ball.position = sub(A.ball.position, scale(n, jv * invA * dt))
    addImpulse(acc, A.ball, scale(n, -jv)) // m·Δv on A (along −n)
  }
  if (B.ball) {
    B.ball.velocity = add(B.ball.velocity, scale(n, jv * invB))
    B.ball.position = add(B.ball.position, scale(n, jv * invB * dt))
    addImpulse(acc, B.ball, scale(n, jv)) // m·Δv on B (along +n)
  }
}

/**
 * One taut pulley-rope velocity constraint. The rope routes a → pulleys[0] → … →
 * pulleys[last] → b over fixed frictionless pulleys, so only the two end segments
 * (a→pulleys[0] and pulleys[last]→b) change length; the inextensible constraint is
 * on the **total path length** Σ|segment| ≤ L. Each ball is pulled toward its
 * nearest pulley with the *same* tension (a fixed pulley redirects, it does not
 * amplify) — the Atwood machine when both ends are balls.
 *
 * Same tension-only, Baumgarte-stabilised structure as `solveRope`, generalised
 * from "the separation rate of one segment" to "the growth rate of the whole path"
 * Ċ = −û_A·v_A − û_B·v_B (û_A, û_B are the unit pull directions from each ball
 * toward its pulley). The effective mass is still 1/(invA + invB) since the pull
 * directions are unit vectors. Anchors (invMass 0) don't move.
 */
function solvePulley(A: RopeNode, B: RopeNode, pulleys: Vec2[], L: number, dt: number, acc?: Map<Ball, Vec2>): void {
  const invA = A.ball ? 1 / A.ball.mass : 0
  const invB = B.ball ? 1 / B.ball.mass : 0
  const invSum = invA + invB
  if (invSum === 0) return // both ends fixed: nothing can move

  const pA = pulleys[0]
  const pB = pulleys[pulleys.length - 1]
  const dA = sub(pA, A.pos)
  const dB = sub(pB, B.pos)
  const sA = length(dA)
  const sB = length(dB)
  if (sA < 1e-9 || sB < 1e-9) return // a ball sitting on its pulley: direction undefined
  const uA = scale(dA, 1 / sA) // unit A → its pulley (pull direction on A)
  const uB = scale(dB, 1 / sB) // unit B → its pulley (pull direction on B)

  // The pulley-to-pulley segments are fixed; only the two end segments vary.
  let mid = 0
  for (let i = 0; i + 1 < pulleys.length; i++) mid += length(sub(pulleys[i + 1], pulleys[i]))
  const C = sA + mid + sB - L
  if (C < 0) return // path shorter than the rope → slack (C == 0 stays active; see solveRope)

  const vA = A.ball ? A.ball.velocity : ZERO
  const vB = B.ball ? B.ball.velocity : ZERO
  // Rate the whole path is stretching, d(sA + sB)/dt = −û_A·v_A − û_B·v_B (>0 ⇒ the
  // ends are paying rope out faster than it can give).
  const rel = -dot(uA, vA) - dot(uB, vB)
  const target = -(ROPE_BAUMGARTE * C) / dt
  // Tension-only: jv < 0 pulls each ball toward its pulley; jv > 0 would feed rope
  // out (a rope can't push), which is when the path is already shortening.
  const jv = Math.min((target - rel) / invSum, 0)
  if (jv === 0) return

  // Pull each ball toward its pulley (−jv ≥ 0), with the matching Δx = Δv·dt.
  if (A.ball) {
    A.ball.velocity = add(A.ball.velocity, scale(uA, -jv * invA))
    A.ball.position = add(A.ball.position, scale(uA, -jv * invA * dt))
    addImpulse(acc, A.ball, scale(uA, -jv)) // m·Δv on A (toward its pulley)
  }
  if (B.ball) {
    B.ball.velocity = add(B.ball.velocity, scale(uB, -jv * invB))
    B.ball.position = add(B.ball.position, scale(uB, -jv * invB * dt))
    addImpulse(acc, B.ball, scale(uB, -jv)) // m·Δv on B (toward its pulley)
  }
}

/** A pulley point that is a ball (movable pulley) rather than a fixed world point. */
function isMovablePulley(p: RopePoint): p is { body: string } {
  return 'body' in p
}

/** A fixed (Vec2) pulley point. */
function isFixedPulley(p: RopePoint): p is Vec2 {
  return !('body' in p)
}

/**
 * Resolve a rope's full path into ordered nodes at the start-of-step geometry:
 * a → pulleys → b, where a fixed pulley is a stationary node and a movable pulley
 * is the referenced ball (with its snapshot position). Null if a movable pulley
 * references a missing ball (a dangling rope is skipped).
 */
function ropePathNodes(
  A: RopeNode,
  B: RopeNode,
  pulleys: RopePoint[],
  byId: Map<string, Ball>,
  prePos: Map<string, Vec2>,
): RopeNode[] | null {
  const nodes: RopeNode[] = [A]
  for (const p of pulleys) {
    if (isMovablePulley(p)) {
      const ball = byId.get(p.body)
      if (!ball) return null
      nodes.push({ pos: prePos.get(ball.id) ?? ball.position, ball })
    } else {
      nodes.push({ pos: p, ball: null })
    }
  }
  nodes.push(B)
  return nodes
}

/**
 * One taut velocity constraint on a rope whose path threads several nodes (some
 * movable balls), generalising `solveRope`/`solvePulley` from one varying segment
 * to the **whole path length** Σ|segment| ≤ L with any node free to move.
 *
 * The path-growth rate is Ċ = Σ_k g_k·v_k, where the constraint gradient at node k
 * is g_k = û_{k−1} − û_k (the two segment units meeting there; one at an end). A
 * scalar impulse λ drives Ċ to the Baumgarte target −β·C/dt with the effective
 * mass K = Σ_k invMass_k·|g_k|², so Δv_k = invMass_k·g_k·λ (and the matching
 * Δx = Δv·dt). Same **tension-only** clamp (λ ≤ 0: the rope pulls the path shorter,
 * never pushes it longer) and energy behaviour as the single-segment solvers, of
 * which this is an exact superset. A *movable* pulley node has both its neighbours
 * pull it (|g_k| ≈ 2), which is the 2:1 mechanical advantage. Anchors and fixed
 * pulleys (no ball) don't move.
 */
function solveRopePath(nodes: RopeNode[], L: number, dt: number, acc?: Map<Ball, Vec2>): void {
  const n = nodes.length
  if (n < 2) return

  // Segment unit vectors and total path length at the (fixed) start-of-step geometry.
  const units: Vec2[] = []
  let total = 0
  for (let i = 0; i < n - 1; i++) {
    const d = sub(nodes[i + 1].pos, nodes[i].pos)
    const l = length(d)
    total += l
    units.push(l < 1e-9 ? ZERO : scale(d, 1 / l))
  }
  const C = total - L
  if (C < 0) return // path shorter than the rope → slack (C == 0 stays active; see solveRope)

  // Constraint gradient per ball (summed over the nodes it occupies), the current
  // growth rate Ċ, and the effective mass K.
  const grad = new Map<Ball, Vec2>()
  for (let k = 0; k < n; k++) {
    const ball = nodes[k].ball
    if (!ball) continue
    const before = k > 0 ? units[k - 1] : ZERO
    const after = k < n - 1 ? units[k] : ZERO
    grad.set(ball, add(grad.get(ball) ?? ZERO, sub(before, after)))
  }
  let rel = 0
  let K = 0
  for (const [ball, g] of grad) {
    rel += dot(g, ball.velocity)
    K += dot(g, g) / ball.mass
  }
  if (K < 1e-12) return // every node fixed / singular

  const target = -(ROPE_BAUMGARTE * C) / dt
  // Tension-only: λ ≤ 0 pulls the path shorter; λ > 0 would feed rope out (a rope
  // can't push), which is when the path is already shortening on its own.
  const lambda = Math.min((target - rel) / K, 0)
  if (lambda === 0) return

  for (const [ball, g] of grad) {
    const dv = scale(g, (lambda / ball.mass)) // Δv = invMass · g · λ
    ball.velocity = add(ball.velocity, dv)
    ball.position = add(ball.position, scale(dv, dt)) // matching Δx = Δv·dt
    addImpulse(acc, ball, scale(g, lambda)) // m·Δv on this node = g·λ
  }
}

/** Unit vector, or zero when the input is degenerate (coincident points). */
function unitOr(v: Vec2): Vec2 {
  const l = length(v)
  return l < 1e-9 ? ZERO : scale(v, 1 / l)
}

/** World position of a pulley point: a fixed point as-is, a movable one's ball. */
function pulleyPos(p: RopePoint, byId: Map<string, Ball>): Vec2 | null {
  return isMovablePulley(p) ? (byId.get(p.body)?.position ?? null) : p
}

/**
 * Unit directions in which the rope leaves each endpoint ball, for placing the
 * free-body tension arrow on the ball's perimeter: toward the other endpoint for a
 * direct rope, or toward the nearest pulley for a routed one.
 */
function ropeAttachDirs(
  rope: Rope,
  aPos: Vec2,
  bPos: Vec2,
  byId: Map<string, Ball>,
): { a: Vec2; b: Vec2 } {
  const pulleys = rope.pulleys
  if (pulleys && pulleys.length > 0) {
    const first = pulleyPos(pulleys[0], byId)
    const last = pulleyPos(pulleys[pulleys.length - 1], byId)
    return {
      a: first ? unitOr(sub(first, aPos)) : ZERO,
      b: last ? unitOr(sub(last, bPos)) : ZERO,
    }
  }
  const n = unitOr(sub(bPos, aPos))
  return { a: n, b: scale(n, -1) }
}

const ZERO: Vec2 = { x: 0, y: 0 }
