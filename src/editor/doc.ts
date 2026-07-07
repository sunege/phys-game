import { useCallback, useState } from 'react'
import type { Arc, ArcConnection, Attractor, Charge, ConstantForce, FieldZone, FluidZone, Goal, Hazard, Rope, RopePoint, Slope, Spring, SpringEnd, StaticBody, Vec2, Wall, WallEdge, Waypoint, World } from '@/engine'
import { add, arcSpan, dot, polygonCentroid, scale, sub } from '@/engine'
import { defineStage, type BallSpec, type StageData } from '@/stages'
import {
  cornerEdges,
  dist,
  distToSegment,
  footOnLine,
  lineIntersect,
  slopeEdgeLine,
  wallCornerPos,
  wallEdgeLine,
  type EdgeLine,
} from './geometry'

/** What the user currently has selected on the canvas (index into balls/statics/springs/ropes). */
export type Selection =
  | { kind: 'ball'; index: number }
  | { kind: 'static'; index: number }
  | { kind: 'spring'; index: number }
  | { kind: 'rope'; index: number }
  | { kind: 'constantForce'; index: number }
  | null

/** A blank starting stage. Defined in `@/stages` (it's authoring data); re-exported
 *  here so the editor's many importers keep their `@/editor/doc` import path. */
export { emptyStage } from '@/stages'

/** All ids currently used by bodies, so new bodies get a unique one. */
export function collectIds(data: StageData): Set<string> {
  const ids = new Set<string>()
  for (const b of data.balls) if (b.id) ids.add(b.id)
  for (const s of data.statics) ids.add(s.id)
  for (const sp of data.springs ?? []) ids.add(sp.id)
  for (const r of data.ropes ?? []) ids.add(r.id)
  for (const cf of data.constantForces ?? []) ids.add(cf.id)
  return ids
}

export function uniqueId(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base
  let n = 2
  while (taken.has(`${base}${n}`)) n++
  return `${base}${n}`
}

/** Does a connector endpoint attach to the body with this id? */
const endRefsBody = (e: SpringEnd, id: string): boolean => 'body' in e && e.body === id

/**
 * Delete the ball at `index` and cascade to everything that referenced it, so the
 * stage never keeps a dangling reference — which would fail validation and block
 * "go to game" while the connector merely *looks* gone. Removes any spring/rope with
 * an endpoint on that body (the common anchor↔object case), any rope that routed
 * over it as a movable pulley, and drops the id from a goal's `targetBalls` (empty ⇒
 * any ball clears it). Absent springs/ropes stay absent.
 */
export function deleteBall(doc: StageData, index: number): StageData {
  const id = doc.balls[index]?.id ?? `ball${index}`
  const next: StageData = { ...doc, balls: doc.balls.filter((_, i) => i !== index) }
  if (doc.springs)
    next.springs = doc.springs.filter((s) => !endRefsBody(s.a, id) && !endRefsBody(s.b, id))
  if (doc.ropes)
    next.ropes = doc.ropes.filter(
      (r) =>
        !endRefsBody(r.a, id) &&
        !endRefsBody(r.b, id) &&
        !(r.pulleys ?? []).some((p) => 'body' in p && p.body === id),
    )
  if (doc.constantForces) next.constantForces = doc.constantForces.filter((cf) => cf.body !== id)
  next.statics = doc.statics.map((s) => {
    if (s.type !== 'goal' || !s.targetBalls?.includes(id)) return s
    const targetBalls = s.targetBalls.filter((t) => t !== id)
    return { ...s, targetBalls: targetBalls.length ? targetBalls : undefined }
  })
  return next
}

export function newWall(center: Vec2, ids: Set<string>): Wall {
  return { id: uniqueId('wall', ids), type: 'wall', position: { ...center }, half: { x: 1, y: 0.5 } }
}

export function newSlope(center: Vec2, ids: Set<string>): Slope {
  return {
    id: uniqueId('slope', ids),
    type: 'slope',
    a: { x: center.x - 2, y: center.y + 1 },
    b: { x: center.x + 2, y: center.y - 1 },
  }
}

export function newGoal(center: Vec2, ids: Set<string>): Goal {
  return { id: uniqueId('goal', ids), type: 'goal', position: { ...center }, half: { x: 1, y: 0.8 } }
}

export function newHazard(center: Vec2, ids: Set<string>): Hazard {
  return { id: uniqueId('hazard', ids), type: 'hazard', position: { ...center }, half: { x: 1, y: 0.5 } }
}

/** Breakable wall — a solid wall that shatters above a kinetic-energy threshold. */
export function newBreakWall(center: Vec2, ids: Set<string>): Wall {
  return {
    id: uniqueId('breakwall', ids),
    type: 'wall',
    position: { ...center },
    half: { x: 0.4, y: 1 },
    breakEnergy: 20,
  }
}

/** Ordered must-pass gate. Pass order defaults to its position in `statics`. */
export function newWaypoint(center: Vec2, ids: Set<string>): Waypoint {
  return { id: uniqueId('waypoint', ids), type: 'waypoint', position: { ...center }, half: { x: 0.6, y: 1 } }
}

/** Point attractor (central inverse-square force). Defaults to a solid-surface star
 *  (exact 1/r² + crash on contact) — edit gm/surfaceRadius in the inspector. */
export function newAttractor(center: Vec2, ids: Set<string>): Attractor {
  return { id: uniqueId('attractor', ids), type: 'attractor', position: { ...center }, gm: 25, surfaceRadius: 0.5 }
}

/** Fluid zone (buoyancy + in-fluid drag). Edit density/drag/size in the inspector. */
export function newFluid(center: Vec2, ids: Set<string>): FluidZone {
  return { id: uniqueId('fluid', ids), type: 'fluid', position: { ...center }, half: { x: 2, y: 2 }, density: 6, drag: 2 }
}

/** Field zone (rectangular E/B region, optionally time-varying). Defaults to a
 *  constant magnetic zone (B into the cyclotron "dee"). Edit E/B and the
 *  oscillation in the inspector. */
export function newField(center: Vec2, ids: Set<string>): FieldZone {
  return { id: uniqueId('field', ids), type: 'field', position: { ...center }, half: { x: 2, y: 2 }, magneticField: 1 }
}

/** Point charge (electrostatic Coulomb force). Defaults to a solid-surface charge
 *  (exact 1/r² + crash on contact) — edit q (sign/strength)/surfaceRadius in the inspector. */
export function newCharge(center: Vec2, ids: Set<string>): Charge {
  return { id: uniqueId('charge', ids), type: 'charge', position: { ...center }, q: 3, surfaceRadius: 0.5 }
}

/** Circular arc (smooth curved surface). Defaults to a concave lower-semicircle —
 *  a bowl/valley the ball rides the inside of. Edit radius / angles (degrees in the
 *  inspector) / concave to make a bump, half-pipe, or floor↔slope fillet. */
export function newArc(center: Vec2, ids: Set<string>): Arc {
  return {
    id: uniqueId('arc', ids),
    type: 'arc',
    position: { ...center },
    radius: 2,
    startAngle: -Math.PI, // from the left point …
    endAngle: 0, // … CCW through the bottom to the right = lower semicircle
    concave: true,
  }
}

export function newBall(center: Vec2, ids: Set<string>): BallSpec {
  return { id: uniqueId('ball', ids), position: { ...center }, radius: 0.3 }
}

/**
 * Build a movable convex-polygon body from the world-space vertices the user
 * clicked. The body's `position` is the polygon's **centroid** (geometric centre) so
 * that body-force / velocity / acceleration vectors originate there, and `shape`
 * holds the vertices as offsets from it (so it translates rigidly); `radius` is the
 * bounding radius from the centroid. The editor draws the bounding (circumscribed)
 * circle separately as a minimum enclosing circle, which need not be centred on the
 * centroid. Coordinates are rounded for clean JSON. The caller validates convexity.
 */
export function newPolygon(worldVerts: Vec2[], ids: Set<string>): BallSpec {
  const round = (n: number) => Math.round(n * 1e3) / 1e3
  const centre = polygonCentroid(worldVerts)
  const shape = worldVerts.map((v) => ({ x: round(v.x - centre.x), y: round(v.y - centre.y) }))
  const radius = round(Math.max(...shape.map((v) => Math.hypot(v.x, v.y))))
  return { id: uniqueId('poly', ids), position: { x: round(centre.x), y: round(centre.y) }, shape, radius, mass: 1 }
}

/**
 * Spring connector. If the stage has a ball, it tethers that ball to an anchor a
 * few metres to its left (rest length = the initial separation, so it starts
 * relaxed); otherwise it spans two anchors. Edit endpoints / k / restLength /
 * damping in the inspector. `body` references the ball's resolved id (the same id
 * `instantiateBall` assigns, so validation accepts it).
 */
export function newSpring(doc: StageData, ids: Set<string>): Spring {
  const id = uniqueId('spring', ids)
  const ball = doc.balls[0]
  if (ball) {
    const bodyId = ball.id ?? 'ball0'
    const anchor: Vec2 = { x: ball.position.x - 3, y: ball.position.y }
    const restLength = Math.hypot(ball.position.x - anchor.x, ball.position.y - anchor.y)
    return { id, type: 'spring', a: { anchor }, b: { body: bodyId }, k: 4, restLength, damping: 0 }
  }
  const c = doc.camera.center
  return {
    id,
    type: 'spring',
    a: { anchor: { x: c.x - 2, y: c.y } },
    b: { anchor: { x: c.x + 2, y: c.y } },
    k: 4,
    restLength: 4,
    damping: 0,
  }
}

/**
 * Rope connector (inextensible, tension-only). Like `newSpring`: if a ball exists
 * it tethers that ball to an anchor a few metres above it (length = the initial
 * separation, so it starts taut); otherwise it spans two anchors. Edit the
 * endpoints / length / breakTension in the inspector.
 */
export function newRope(doc: StageData, ids: Set<string>): Rope {
  const id = uniqueId('rope', ids)
  const ball = doc.balls[0]
  if (ball) {
    const bodyId = ball.id ?? 'ball0'
    const anchor: Vec2 = { x: ball.position.x, y: ball.position.y + 3 }
    const length = Math.hypot(ball.position.x - anchor.x, ball.position.y - anchor.y)
    return { id, type: 'rope', a: { anchor }, b: { body: bodyId }, length }
  }
  const c = doc.camera.center
  return {
    id,
    type: 'rope',
    a: { anchor: { x: c.x, y: c.y + 2 } },
    b: { anchor: { x: c.x, y: c.y - 2 } },
    length: 4,
  }
}

/**
 * Constant-force tether ("定力装置"). Attaches to the first ball (the device pulls a
 * single body) with a default rightward 10 N force. Edit the target body / magnitude /
 * direction and the per-scene lock flags in the inspector. `body` references the ball's
 * resolved id (the same id `instantiateBall` assigns, so validation accepts it). When the
 * stage has no ball yet it points at `ball0`, so add a ball before "go to game".
 */
export function newConstantForce(doc: StageData, ids: Set<string>): ConstantForce {
  return {
    id: uniqueId('cforce', ids),
    type: 'constantForce',
    body: doc.balls[0]?.id ?? 'ball0',
    force: { x: 10, y: 0 },
  }
}

/**
 * Rigid rod (fixed-length joint). A rope with `rigid: true`: same endpoints/length
 * machinery, but the constraint is bidirectional (resists compression too), so it
 * holds its length exactly. Tethers a body to an anchor a few metres above it, or
 * spans two anchors when no ball exists yet — like `newRope`.
 */
export function newRod(doc: StageData, ids: Set<string>): Rope {
  return { ...newRope(doc, ids), rigid: true }
}

// --- Pulley editing (fixed-point routing of a rope) ------------------------
// A rope's `pulleys` is the ordered list of fixed points the path threads
// through (a → pulleys[0] → … → pulleys[last] → b). These pure helpers are
// shared by the canvas drag and the inspector list so the mutation lives in
// one tested place.

/** Append a pulley point to the rope's path (closest to end b). */
export function addRopePulley(r: Rope, point: Vec2): Rope {
  return { ...r, pulleys: [...(r.pulleys ?? []), { ...point }] }
}

/** Insert a pulley point at path position `index` (0 = before the first pulley /
 *  just after end a; pulleys.length = after the last / just before end b). Used by
 *  the canvas "add pulley" tool, which inserts at the clicked segment so the path
 *  order matches the drawing. A fixed point stays put; a `{ body }` reference makes
 *  the rope route over that ball (a movable pulley). */
export function insertRopePulley(r: Rope, index: number, point: RopePoint): Rope {
  const pulleys = (r.pulleys ?? []).slice()
  const i = Math.max(0, Math.min(index, pulleys.length))
  pulleys.splice(i, 0, 'body' in point ? { body: point.body } : { ...point })
  return { ...r, pulleys }
}

/** Move pulley `index` to a new point (no-op if the index is absent). */
export function moveRopePulley(r: Rope, index: number, point: Vec2): Rope {
  const pulleys = (r.pulleys ?? []).slice()
  if (!pulleys[index]) return r
  pulleys[index] = { ...point }
  return { ...r, pulleys }
}

/** Replace pulley `index` with a fixed world point or a movable (ball) reference
 *  ({ body }). Lets the editor turn a fixed pulley into a *movable* one (the load it
 *  carries feels 2× the tension) and back. No-op if the index is absent. */
export function setRopePulley(r: Rope, index: number, point: RopePoint): Rope {
  const pulleys = (r.pulleys ?? []).slice()
  if (!pulleys[index]) return r
  pulleys[index] = 'body' in point ? { body: point.body } : { ...point }
  return { ...r, pulleys }
}

/** Remove pulley `index`. When the last one goes, drop the key so the rope
 *  reverts to a clean direct (2-point) rope. */
export function removeRopePulley(r: Rope, index: number): Rope {
  const pulleys = (r.pulleys ?? []).filter((_, i) => i !== index)
  if (pulleys.length > 0) return { ...r, pulleys }
  const next = { ...r }
  delete next.pulleys
  return next
}

// --- Rope path geometry (drawn shape ↔ constraint length) ------------------
// A rope is drawn as the polyline a → pulleys → b. These resolve that polyline
// in world space so the canvas can hit-test the *drawn* (bent) rope and keep the
// constraint length following the drawing.

/** Resolve a ball's world position by its id (matching `instantiateBall`'s
 *  id assignment so authored body refs line up with the built world). */
function ballPos(doc: StageData, id: string): Vec2 | null {
  return doc.balls.find((b, i) => (b.id ?? `ball${i}`) === id)?.position ?? null
}

/** World attach point of a spring/rope endpoint: an anchor point, or the
 *  referenced body's centre offset by `at` (a vertex / edge-midpoint tie). Null if
 *  a referenced body is missing. */
export function endAttachWorld(doc: StageData, e: SpringEnd): Vec2 | null {
  if ('anchor' in e) return e.anchor
  const p = ballPos(doc, e.body)
  return p && e.at ? add(p, e.at) : p
}

/** World positions of every node on a rope's drawn path (a → pulleys → b), or
 *  null if any referenced body is missing. */
export function ropePathWorld(doc: StageData, r: Rope): Vec2[] | null {
  const endWorld = (e: SpringEnd): Vec2 | null => endAttachWorld(doc, e)
  const a = endWorld(r.a)
  const b = endWorld(r.b)
  if (!a || !b) return null
  const mid: Vec2[] = []
  for (const p of r.pulleys ?? []) {
    const w = 'body' in p ? ballPos(doc, p.body) : p
    if (!w) return null
    mid.push(w)
  }
  return [a, ...mid, b]
}

/** Total length of a polyline. */
export function ropePathLength(nodes: Vec2[]): number {
  let total = 0
  for (let i = 1; i < nodes.length; i++) total += Math.hypot(nodes[i].x - nodes[i - 1].x, nodes[i].y - nodes[i - 1].y)
  return total
}

/** Set the rope's natural length to its current drawn path length (= taut as
 *  drawn). Called after dragging a rope endpoint / pulley so the constraint
 *  follows the picture. No-op if a referenced body is missing. */
export function retautRope(doc: StageData, r: Rope): Rope {
  const nodes = ropePathWorld(doc, r)
  if (!nodes || nodes.length < 2) return r
  return { ...r, length: Math.round(ropePathLength(nodes) * 1e4) / 1e4 }
}

/** Does this rope reference ball `id` — as an endpoint or a movable pulley? */
export function ropeReferencesBall(r: Rope, id: string): boolean {
  const endRef = (e: SpringEnd): boolean => 'body' in e && e.body === id
  return endRef(r.a) || endRef(r.b) || (r.pulleys ?? []).some((p) => 'body' in p && p.body === id)
}

/** Re-taut every rope attached to ball `id` so dragging a rope-connected ball (an
 *  endpoint or a movable pulley) keeps its rope(s) taut as drawn — an *editor*
 *  authoring aid only (the running game leaves length fixed and lets ropes go
 *  slack). No-op when the ball touches no rope. */
export function retautRopesForBall(doc: StageData, id: string): StageData {
  if (!doc.ropes?.some((r) => ropeReferencesBall(r, id))) return doc
  return { ...doc, ropes: doc.ropes.map((r) => (ropeReferencesBall(r, id) ? retautRope(doc, r) : r)) }
}

/** Nearest rope to point `p` (within `slop`) and which drawn path segment it hit
 *  — the segment index doubles as the `pulleys` insert position for that gap.
 *  Tests the full bent polyline so a rope routed over pulleys is clickable. */
export function nearestRopeSegment(
  doc: StageData,
  p: Vec2,
  slop: number,
): { index: number; seg: number } | null {
  const ropes = doc.ropes ?? []
  let best: { index: number; seg: number; d: number } | null = null
  for (let i = ropes.length - 1; i >= 0; i--) {
    const nodes = ropePathWorld(doc, ropes[i])
    if (!nodes) continue
    for (let s = 0; s < nodes.length - 1; s++) {
      const d = distToSegment(p, nodes[s], nodes[s + 1])
      if (d <= slop && (best === null || d < best.d)) best = { index: i, seg: s, d }
    }
  }
  return best ? { index: best.index, seg: best.seg } : null
}

/**
 * Set (or clear, with `at = null`) the attach offset on a spring/rope endpoint
 * (`end` = 'a'/'b'). The offset is in the connected body's frame (relative to its
 * `position`/centroid) so the connector ties to a polygon vertex or edge midpoint
 * instead of the centre. Ropes are re-tauted so the drawn length follows the new
 * attach point. No-op if the connector / end isn't a body reference.
 */
export function setConnectorAttach(
  doc: StageData,
  kind: 'spring' | 'rope',
  index: number,
  end: 'a' | 'b',
  at: Vec2 | null,
): StageData {
  const withEnd = (e: SpringEnd): SpringEnd | null => {
    if (!('body' in e)) return null
    return at ? { body: e.body, at: { ...at } } : { body: e.body }
  }
  if (kind === 'spring') {
    const sp = doc.springs?.[index]
    if (!sp) return doc
    const next = withEnd(end === 'a' ? sp.a : sp.b)
    if (!next) return doc
    const springs = (doc.springs ?? []).slice()
    springs[index] = end === 'a' ? { ...sp, a: next } : { ...sp, b: next }
    return { ...doc, springs }
  }
  const r = doc.ropes?.[index]
  if (!r) return doc
  const next = withEnd(end === 'a' ? r.a : r.b)
  if (!next) return doc
  const ropes = (doc.ropes ?? []).slice()
  ropes[index] = retautRope(doc, end === 'a' ? { ...r, a: next } : { ...r, b: next })
  return { ...doc, ropes }
}

// --- Arc tangent connections (editor-only smooth attach to walls/slopes) ----
// An arc end can be made tangent to a wall edge / slope so there is no step (gap)
// or kink. The connection (`ArcConnection`, stored on the arc; engine ignores it)
// is re-solved into the arc's centre/radius/angles whenever a host or the arc's
// free end moves. The contact is either pinned at a vertex or slides along the
// edge; with two connections the circle is fully determined (and can be
// geometrically impossible → solver returns null = "接続できません"). All pure.

const ARC_TOL = 1e-3

/** One end's resolved attachment: the edge line + an optional pinned contact. */
interface Anchor {
  /** Pinned contact point, or null when the contact slides along the edge. */
  pin: Vec2 | null
  edge: EdgeLine
}

interface SolvedArc {
  position: Vec2
  radius: number
  startAngle: number
  endAngle: number
}

/** Current world position of an arc endpoint (`a` = start angle, `b` = end). */
function arcEndpoint(arc: Arc, which: 'a' | 'b'): Vec2 {
  const ang = which === 'a' ? arc.startAngle : arc.endAngle
  return { x: arc.position.x + arc.radius * Math.cos(ang), y: arc.position.y + arc.radius * Math.sin(ang) }
}

/** Resolve a stored connection to current world geometry, or null if its host is
 *  missing / type-mismatched (then that side is treated as unconnected). */
function anchorOf(conn: ArcConnection, statics: StaticBody[]): Anchor | null {
  const host = statics.find((s) => s.id === conn.host)
  if (!host) return null
  if (host.type === 'wall') {
    if (conn.edge === 'slope') return null
    const pin = conn.pin && conn.pin !== 'a' && conn.pin !== 'b' ? wallCornerPos(host, conn.pin) : null
    return { pin, edge: wallEdgeLine(host, conn.edge) }
  }
  if (host.type === 'slope') {
    if (conn.edge !== 'slope') return null
    const pin = conn.pin === 'a' ? { ...host.a } : conn.pin === 'b' ? { ...host.b } : null
    return { pin, edge: slopeEdgeLine(host) }
  }
  return null
}

/** One connected end: keep the radius, slide the whole arc so the end sits on the
 *  contact, tangent to the edge; the free end follows (span preserved). */
function solveOne(arc: Arc, anchor: Anchor, end: 'a' | 'b'): SolvedArc | null {
  const r = arc.radius
  if (r <= ARC_TOL) return null
  const { edge } = anchor
  const contact = anchor.pin ?? footOnLine(arcEndpoint(arc, end), edge.A, edge.d)
  // Centre lies ±n from the contact; keep the side nearest the current centre.
  const cPlus = add(contact, scale(edge.n, r))
  const cMinus = add(contact, scale(edge.n, -r))
  const C = dist(cPlus, arc.position) <= dist(cMinus, arc.position) ? cPlus : cMinus
  const theta = Math.atan2(contact.y - C.y, contact.x - C.x)
  const span = arcSpan(arc.startAngle, arc.endAngle)
  return {
    position: C,
    radius: r,
    startAngle: end === 'a' ? theta : theta - span,
    endAngle: end === 'a' ? theta + span : theta,
  }
}

/** PIN + SLIDE: centre on the pin's normal line at distance r=|t| from the pin,
 *  also tangent to the slide edge. Solve g + t·h = ±t (g,h from the two normals);
 *  pick the branch whose centre stays on the arc's current side. */
function pinSlide(arc: Arc, pin: Anchor, slide: Anchor): { C: Vec2; r: number; contactSlide: Vec2 } | null {
  const P = pin.pin as Vec2
  const nPin = pin.edge.n
  const g = dot(sub(P, slide.edge.A), slide.edge.n)
  const h = dot(nPin, slide.edge.n)
  const cands: { C: Vec2; r: number }[] = []
  if (Math.abs(1 - h) > 1e-6) {
    const t = g / (1 - h)
    cands.push({ C: add(P, scale(nPin, t)), r: Math.abs(t) })
  }
  if (Math.abs(1 + h) > 1e-6) {
    const t = -g / (1 + h)
    cands.push({ C: add(P, scale(nPin, t)), r: Math.abs(t) })
  }
  const valid = cands.filter((c) => c.r > ARC_TOL).sort((x, y) => dist(x.C, arc.position) - dist(y.C, arc.position))
  if (!valid.length) return null
  const best = valid[0]
  return { C: best.C, r: best.r, contactSlide: footOnLine(best.C, slide.edge.A, slide.edge.d) }
}

/** SLIDE + SLIDE: classic fillet — centre at distance r from both edge lines.
 *  Try the four inward/outward sign combos, keep the one nearest the current
 *  centre. Null when the edges are parallel (no unique intersection). */
function slideSlideCentre(arc: Arc, e1: EdgeLine, e2: EdgeLine, r: number): Vec2 | null {
  const det = e1.n.x * e2.n.y - e1.n.y * e2.n.x
  if (Math.abs(det) < 1e-9) return null
  const base1 = dot(e1.A, e1.n)
  const base2 = dot(e2.A, e2.n)
  let best: Vec2 | null = null
  let bestD = Infinity
  for (const s1 of [1, -1] as const)
    for (const s2 of [1, -1] as const) {
      const b1 = base1 + s1 * r
      const b2 = base2 + s2 * r
      const C = { x: (b1 * e2.n.y - b2 * e1.n.y) / det, y: (e1.n.x * b2 - e2.n.x * b1) / det }
      const d = dist(C, arc.position)
      if (d < bestD) {
        bestD = d
        best = C
      }
    }
  return best
}

/** Both ends connected: solve the unique circle. Radius is derived except for
 *  slide+slide, where the arc's current radius is the lever. */
function solveTwo(arc: Arc, ca: Anchor, cb: Anchor): SolvedArc | null {
  let C: Vec2 | null
  let r: number
  let contactA: Vec2
  let contactB: Vec2
  const aPin = ca.pin !== null
  const bPin = cb.pin !== null
  if (aPin && bPin) {
    C = lineIntersect(ca.pin as Vec2, ca.edge.n, cb.pin as Vec2, cb.edge.n)
    if (!C) return null
    const r1 = dist(C, ca.pin as Vec2)
    const r2 = dist(C, cb.pin as Vec2)
    if (Math.abs(r1 - r2) > Math.max(0.02, 0.01 * Math.max(r1, r2))) return null // 接続できません
    r = (r1 + r2) / 2
    contactA = ca.pin as Vec2
    contactB = cb.pin as Vec2
  } else if (aPin !== bPin) {
    const res = pinSlide(arc, aPin ? ca : cb, aPin ? cb : ca)
    if (!res) return null
    C = res.C
    r = res.r
    contactA = aPin ? (ca.pin as Vec2) : res.contactSlide
    contactB = aPin ? res.contactSlide : (cb.pin as Vec2)
  } else {
    r = arc.radius
    if (r <= ARC_TOL) return null
    C = slideSlideCentre(arc, ca.edge, cb.edge, r)
    if (!C) return null
    contactA = footOnLine(C, ca.edge.A, ca.edge.d)
    contactB = footOnLine(C, cb.edge.A, cb.edge.d)
  }
  if (r <= ARC_TOL) return null
  return {
    position: C,
    radius: r,
    startAngle: Math.atan2(contactA.y - C.y, contactA.x - C.x),
    endAngle: Math.atan2(contactB.y - C.y, contactB.x - C.x),
  }
}

/** Solve one arc's geometry from its stored connections, or null if there are no
 *  (live) connections or the two-end geometry is impossible. */
function solveArc(arc: Arc, statics: StaticBody[]): SolvedArc | null {
  const ca = arc.connect?.a ? anchorOf(arc.connect.a, statics) : null
  const cb = arc.connect?.b ? anchorOf(arc.connect.b, statics) : null
  if (ca && cb) return solveTwo(arc, ca, cb)
  if (ca) return solveOne(arc, ca, 'a')
  if (cb) return solveOne(arc, cb, 'b')
  return null
}

function sameArcGeom(a: SolvedArc, b: Arc): boolean {
  const close = (x: number, y: number) => Math.abs(x - y) < 1e-9
  return (
    close(a.position.x, b.position.x) &&
    close(a.position.y, b.position.y) &&
    close(a.radius, b.radius) &&
    close(a.startAngle, b.startAngle) &&
    close(a.endAngle, b.endAngle)
  )
}

/**
 * Re-derive every connected arc's centre/radius/angles from its stored tangent
 * connections and the current host geometry. Pure & idempotent; returns the same
 * doc reference when nothing moved (so it is safe to run after every edit). An
 * arc whose connection is currently impossible keeps its last geometry.
 */
export function resolveArcConnections(doc: StageData): StageData {
  let changed = false
  const statics = doc.statics.map((s) => {
    if (s.type !== 'arc' || !s.connect || (!s.connect.a && !s.connect.b)) return s
    const solved = solveArc(s, doc.statics)
    if (!solved || sameArcGeom(solved, s)) return s
    changed = true
    return { ...s, ...solved }
  })
  return changed ? { ...doc, statics } : doc
}

/**
 * Attach arc `arcIndex`'s end (`a`/`b`) to a wall/slope anchor and re-solve. Returns
 * the updated doc, or **null when the result is geometrically impossible** (e.g.
 * two pinned ends whose radii disagree, or parallel edges) so the caller can show
 * "接続できません" and keep the old doc.
 */
export function connectArcEndpoint(
  doc: StageData,
  arcIndex: number,
  end: 'a' | 'b',
  conn: ArcConnection,
): StageData | null {
  const s = doc.statics[arcIndex]
  if (!s || s.type !== 'arc') return null
  const candidate: Arc = { ...s, connect: { ...(s.connect ?? {}), [end]: conn } }
  const solved = solveArc(candidate, doc.statics)
  if (!solved) return null
  const statics = doc.statics.slice()
  statics[arcIndex] = { ...candidate, ...solved }
  return { ...doc, statics }
}

/** Remove one end's connection (panel "解除"); re-solve any remaining one. The now
 *  free arc keeps its last geometry. */
export function disconnectArcEndpoint(doc: StageData, arcIndex: number, end: 'a' | 'b'): StageData {
  const s = doc.statics[arcIndex]
  if (!s || s.type !== 'arc' || !s.connect) return doc
  const connect = { ...s.connect }
  delete connect[end]
  const nextArc: Arc = { ...s }
  if (connect.a || connect.b) nextArc.connect = connect
  else delete nextArc.connect
  const statics = doc.statics.slice()
  statics[arcIndex] = nextArc
  return resolveArcConnections({ ...doc, statics })
}

/** Swap the two ends' connections (panel "反転"): flips the solid side to the
 *  complementary arc while keeping `a` = the start-angle endpoint. */
export function swapArcConnections(doc: StageData, arcIndex: number): StageData {
  const s = doc.statics[arcIndex]
  if (!s || s.type !== 'arc' || !s.connect || !s.connect.a || !s.connect.b) return doc
  const statics = doc.statics.slice()
  statics[arcIndex] = { ...s, connect: { a: s.connect.b, b: s.connect.a } }
  return resolveArcConnections({ ...doc, statics })
}

/** Switch a wall-corner pin's tangent edge to the other edge meeting at that
 *  corner (panel "接線切替"); no-op for slope / sliding contacts. Re-solves. */
export function toggleArcConnEdge(doc: StageData, arcIndex: number, end: 'a' | 'b'): StageData {
  const s = doc.statics[arcIndex]
  if (!s || s.type !== 'arc' || !s.connect) return doc
  const conn = s.connect[end]
  if (!conn || conn.edge === 'slope' || conn.pin === undefined || conn.pin === 'a' || conn.pin === 'b') return doc
  const [h, v] = cornerEdges(conn.pin)
  const nextEdge: WallEdge = conn.edge === h ? v : h
  const statics = doc.statics.slice()
  statics[arcIndex] = { ...s, connect: { ...s.connect, [end]: { ...conn, edge: nextEdge } } }
  const solved = solveArc(statics[arcIndex] as Arc, statics)
  if (!solved) return doc // keep old if the flipped edge is impossible
  statics[arcIndex] = { ...(statics[arcIndex] as Arc), ...solved }
  return { ...doc, statics }
}

/** Wrap stage data in a live `World` for rendering/test-running (bodies cloned). */
export function buildWorld(data: StageData): World {
  const { balls, statics, springs, ropes, constantForces } = defineStage(data).build()
  return {
    params: { ...data.initialParams },
    balls,
    statics,
    ...(springs ? { springs } : {}),
    ...(ropes ? { ropes } : {}),
    ...(constantForces ? { constantForces } : {}),
    reachedGoal: false,
    failed: false,
    time: 0,
  }
}

// --- Document state with undo/redo ----------------------------------------

const HISTORY_LIMIT = 100

export interface StageDoc {
  doc: StageData
  /** Commit a change and push the previous state onto the undo stack. */
  setDoc: (next: StageData) => void
  /** Replace the current state without touching history (live drag frames). */
  replaceDoc: (next: StageData) => void
  /** Replace and wipe history (new / import). */
  resetDoc: (next: StageData) => void
  undo: () => void
  redo: () => void
  canUndo: boolean
  canRedo: boolean
}

/**
 * Holds the edited stage with a simple undo/redo history. Continuous edits
 * (canvas drags) call `replaceDoc` after a single `setDoc`, so one drag is one
 * undo step; discrete inspector edits each `setDoc` (one step per change).
 */
export function useStageDoc(initial: StageData): StageDoc {
  const [present, setPresent] = useState(initial)
  const [past, setPast] = useState<StageData[]>([])
  const [future, setFuture] = useState<StageData[]>([])

  const setDoc = useCallback(
    (next: StageData) => {
      setPast((p) => [...p.slice(-(HISTORY_LIMIT - 1)), present])
      setFuture([])
      setPresent(next)
    },
    [present],
  )

  const replaceDoc = useCallback((next: StageData) => setPresent(next), [])

  const resetDoc = useCallback((next: StageData) => {
    setPast([])
    setFuture([])
    setPresent(next)
  }, [])

  const undo = useCallback(() => {
    if (past.length === 0) return
    setPresent(past[past.length - 1])
    setPast((p) => p.slice(0, -1))
    setFuture((f) => [...f, present])
  }, [past, present])

  const redo = useCallback(() => {
    if (future.length === 0) return
    setPresent(future[future.length - 1])
    setFuture((f) => f.slice(0, -1))
    setPast((p) => [...p, present])
  }, [future, present])

  return {
    doc: present,
    setDoc,
    replaceDoc,
    resetDoc,
    undo,
    redo,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
  }
}

/** Clean stage data into pretty JSON for export (drops empty extra goals). */
export function toJson(data: StageData): string {
  const out: StageData = { ...data }
  if (!out.extraGoals || out.extraGoals.length === 0) delete out.extraGoals
  return JSON.stringify(out, null, 2)
}
