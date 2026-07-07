import { add, length, scale, sub, vec, type AppliedForce, type Ball, type ForceKind, type Vec2 } from '@/engine'
import type { Camera } from './camera'

/**
 * World length drawn per 1 m/s of velocity (the velocity arrow scale). Shared by
 * the velocity overlay and the drag-to-edit handle so the arrow tip and the grab
 * handle coincide.
 */
export const VEL_WORLD_PER_MS = 0.25

/** Minimum world length of the velocity handle so it stays grabbable near v≈0. */
const VEL_HANDLE_MIN_WORLD = 0.7

/**
 * World position of the velocity arrow tip / drag handle for a ball. Inflated to
 * a minimum length (in the velocity's direction, or +x at rest) so the handle is
 * always grabbable even when the initial velocity is ~0.
 */
export function velocityHandleWorld(ballPos: Vec2, velocity: Vec2): Vec2 {
  const tip = add(ballPos, scale(velocity, VEL_WORLD_PER_MS))
  const d = sub(tip, ballPos)
  const len = length(d)
  if (len < VEL_HANDLE_MIN_WORLD) {
    const dir = len > 1e-6 ? scale(d, 1 / len) : vec(1, 0)
    return add(ballPos, scale(dir, VEL_HANDLE_MIN_WORLD))
  }
  return tip
}

/**
 * Arrow shaft widths (px), one per observation quantity. Acceleration is drawn
 * thickest, force next, velocity thinnest. Combined with the draw order (thick
 * first, thin last in renderer.ts), overlapping arrows stay legible: a thinner
 * arrow is never fully hidden behind a thicker one because it is drawn on top.
 */
export const ACC_WIDTH = 5.5
export const FORCE_WIDTH = 4
export const VEL_WIDTH = 2.5

/** Per-quantity arrow styling so the three observation vectors read apart at a
 *  glance: velocity = solid filled head; acceleration = hollow (open) head;
 *  force = solid filled head plus a dot marking its application point. The shaft
 *  width also tiers them (acceleration thickest → velocity thinnest). */
export interface ArrowStyle {
  /** Draw the arrowhead as an open (white-filled) outline instead of solid. */
  hollow?: boolean
  /** Mark the arrow's origin with a small filled dot (the application point). */
  originDot?: boolean
  /** Shaft width in px; defaults to the velocity width. The head scales with it. */
  width?: number
  /** Draw the shaft dashed — used to mark a fictitious (pseudo) force. */
  dash?: boolean
  /** Shift the whole arrow this many px along a canonicalised perpendicular to its
   *  direction, so collinear arrows (e.g. gravity vs normal) sit side by side instead
   *  of overlapping. The sign is canonicalised (see `drawVector`) so an anti-parallel
   *  pair separates rather than collapsing. */
  perpPx?: number
}

/**
 * Draw an arrow from a world-space origin along a world-space vector, scaled by
 * `pxPerUnit` (screen pixels per unit of the quantity, e.g. per m/s). Returns
 * early for negligible vectors so resting bodies don't show jittery stubs. The
 * `style` picks the head shape (filled vs hollow) and whether to mark the
 * application point — used to distinguish velocity / acceleration / force.
 */
export function drawVector(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  originWorld: Vec2,
  vector: Vec2,
  pxPerUnit: number,
  color: string,
  style: ArrowStyle = {},
): void {
  const mag = length(vector)
  if (mag < 1e-3) return

  const o = cam.toScreen(originWorld)
  // Screen y is flipped, so negate vector.y when drawing in pixels.
  let endX = o.x + vector.x * pxPerUnit
  let endY = o.y - vector.y * pxPerUnit
  let start = o
  // Optional perpendicular shift: move the whole arrow sideways so collinear arrows
  // separate into parallel lanes. The perpendicular is the arrow's screen direction
  // rotated +90°, but its SIGN is canonicalised to a fixed half-plane (px ≥ 0, then
  // py ≥ 0 on the tie) so that two collinear arrows pointing *opposite* ways — e.g.
  // gravity ↓ vs the normal/contact/tension ↑ that balances it — shift to a
  // consistent screen side. Without this, an anti-parallel pair would derive
  // opposite perpendiculars and the symmetric lane offsets (−d, +d) from
  // `collinearLaneOffsets` would collapse back on top of each other.
  if (style.perpPx) {
    const dx = endX - o.x
    const dy = endY - o.y
    const len = Math.hypot(dx, dy) || 1
    let px = -dy / len
    let py = dx / len
    if (px < -1e-9 || (Math.abs(px) <= 1e-9 && py < 0)) {
      px = -px
      py = -py
    }
    const ox = px * style.perpPx
    const oy = py * style.perpPx
    start = { x: o.x + ox, y: o.y + oy }
    endX += ox
    endY += oy
  }

  const angle = Math.atan2(endY - start.y, endX - start.x)
  // Shaft width tiers the three quantities; the natural head scales with it so
  // thick arrows keep a proportionate head (≈9 px at the default velocity width).
  const baseWidth = style.width ?? VEL_WIDTH
  const naturalHead = 6 + baseWidth * 1.2
  // Short arrows: a fixed-size head would dominate ("all head, no shaft") and
  // misread as a large vector. This is a measuring tool, so keep the shaft length
  // strictly linear in the quantity and shrink only the *decoration* — cap the
  // head to a fraction of the shaft, and taper the shaft width in tandem so a
  // short arrow stays proportioned instead of a wide stub. Applies to every arrow
  // (velocity / acceleration / force) so they stay consistent.
  const shaftLen = Math.hypot(endX - start.x, endY - start.y)
  const head = Math.min(naturalHead, shaftLen * 0.6)
  const width = baseWidth * (0.5 + 0.5 * Math.min(1, shaftLen / naturalHead))

  ctx.save()
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = width
  ctx.lineJoin = 'round'

  // Application-point marker at the arrow origin (force diagrams).
  if (style.originDot) {
    ctx.beginPath()
    ctx.arc(start.x, start.y, 3, 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.beginPath()
  if (style.dash) ctx.setLineDash([7, 5])
  ctx.moveTo(start.x, start.y)
  ctx.lineTo(endX, endY)
  ctx.stroke()
  ctx.setLineDash([])

  ctx.beginPath()
  ctx.moveTo(endX, endY)
  ctx.lineTo(endX - head * Math.cos(angle - Math.PI / 6), endY - head * Math.sin(angle - Math.PI / 6))
  ctx.lineTo(endX - head * Math.cos(angle + Math.PI / 6), endY - head * Math.sin(angle + Math.PI / 6))
  ctx.closePath()
  if (style.hollow) {
    // Open (hollow) head: white fill + coloured outline — the acceleration cue.
    ctx.fillStyle = '#ffffff'
    ctx.fill()
    ctx.stroke()
  } else {
    ctx.fill()
  }
  ctx.restore()
}

const css = (name: string): string =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#000'

const ZERO: Vec2 = { x: 0, y: 0 }

/** Screen pixels drawn per m/s² of acceleration (the acceleration-arrow scale).
 *  Exported so label placement can reconstruct the acceleration arrow's screen
 *  segment and keep readouts clear of it. */
export const ACC_PX_PER_MSS = 0.08

/** Velocity arrow at an explicit world position (used by the scrub-ghost preview
 *  where there is no live Ball). `ref` subtracts the reference-frame velocity. */
export function drawVelocityAt(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  position: Vec2,
  velocity: Vec2,
  ref: Vec2 = ZERO,
): void {
  drawVector(ctx, cam, position, sub(velocity, ref), cam.scale * VEL_WORLD_PER_MS, css('--color-vec-velocity'), {
    width: VEL_WIDTH,
  })
}

/** Acceleration arrow at an explicit world position (scrub-ghost preview). Drawn
 *  with a hollow (open) head so it is distinct from the solid velocity arrow. */
export function drawAccelerationAt(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  position: Vec2,
  acceleration: Vec2,
  ref: Vec2 = ZERO,
): void {
  drawVector(
    ctx,
    cam,
    position,
    sub(acceleration, ref),
    cam.scale * ACC_PX_PER_MSS,
    css('--color-vec-acceleration'),
    { hollow: true, width: ACC_WIDTH },
  )
}

/**
 * Velocity vector overlay (observation level ≥ 2). `ref` is the reference-frame
 * velocity to subtract (relative motion, A-4); ground frame when omitted. Pure
 * display — the ball's stored velocity is unchanged.
 */
export function drawVelocity(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  ball: Ball,
  ref: Vec2 = ZERO,
): void {
  drawVelocityAt(ctx, cam, ball.position, ball.velocity, ref)
}

/** Acceleration vector overlay (level ≥ 3). `ref` subtracts the reference
 *  frame's acceleration (relative motion, A-4); ground frame when omitted. */
export function drawAcceleration(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  ball: Ball,
  ref: Vec2 = ZERO,
): void {
  drawAccelerationAt(ctx, cam, ball.position, ball.acceleration, ref)
}

/** Screen pixels drawn per newton of force (the force-arrow scale). Exported so the
 *  constant-force device's string can grow at the *same* rate as the FBD force arrow
 *  (they share a start point and direction), keeping the puller/label clear of the
 *  arrowhead — see `CFORCE_LEN_PER_N`. */
export const FORCE_PX_PER_N = 0.08

/** CSS variable holding each force kind's colour. */
const FORCE_VAR: Record<ForceKind, string> = {
  gravity: '--color-vec-force',
  normal: '--color-vec-normal',
  friction: '--color-vec-friction',
  drag: '--color-vec-drag',
  spring: '--color-vec-spring',
  contact: '--color-vec-contact',
  attractor: '--color-vec-attractor',
  buoyancy: '--color-vec-buoyancy',
  coulomb: '--color-vec-coulomb',
  electric: '--color-vec-electric',
  magnetic: '--color-vec-magnetic',
  tension: '--color-vec-tension',
  constantForce: '--color-vec-constantforce',
  inertial: '--color-vec-inertial',
}

/** Human label for each force kind (for the legend). */
export const FORCE_LABEL: Record<ForceKind, string> = {
  gravity: '重力',
  normal: '垂直抗力',
  friction: '摩擦力',
  drag: '空気抵抗',
  spring: 'バネ力',
  contact: '接触力',
  attractor: '引力',
  buoyancy: '浮力',
  coulomb: '静電気力',
  electric: '電場の力',
  magnetic: 'ローレンツ力',
  tension: '張力',
  constantForce: '定力',
  inertial: '慣性力',
}

/** A stable order so the legend / overlap layering is deterministic. */
const FORCE_ORDER: ForceKind[] = [
  'gravity',
  'normal',
  'friction',
  'drag',
  'spring',
  'contact',
  'attractor',
  'buoyancy',
  'coulomb',
  'electric',
  'magnetic',
  'tension',
  'constantForce',
  'inertial',
]

/** Which force arrows the free-body overlay shows: the individual component
 *  forces, or just the resultant (net). The two are mutually exclusive so the
 *  diagram never mixes "the forces" with "their sum" (the player toggles). */
export type ForceView = 'components' | 'resultant'

/**
 * Free-body diagram overlay (force scope, level ≥ 4). Reads `ball.appliedForces`,
 * populated by `step` (gravity / normal support / friction / drag / spring /
 * contact / field forces). Two mutually-exclusive views (player toggle):
 *  - 'components': every force as a colour-coded arrow from its application
 *    point (a ball in equilibrium shows balanced arrows).
 *  - 'resultant': only the net force (their vector sum), from the centre.
 */
export function drawFreeBody(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  ball: Ball,
  view: ForceView = 'components',
  pseudo?: Vec2,
): void {
  drawFreeBodyAt(ctx, cam, ball.position, ball.appliedForces, view, pseudo)
}

/** Px between adjacent arrows in a collinear lane group (see `collinearLaneOffsets`). */
const LANE_SPACING = 7

/**
 * Perpendicular lane offset (px) for each force so that forces sharing a line of
 * action (parallel *or* anti-parallel directions — gravity vs normal, a contact pair,
 * …) are drawn side by side instead of on top of each other. Forces are grouped by
 * collinear direction; each group of n is spread symmetrically about 0 with
 * `LANE_SPACING` between lanes. Singletons (and zero-length forces) get 0. Returns one
 * offset per input force, in order. Display-only.
 *
 * The returned scalars are signed lane positions; `drawVector` turns them into screen
 * shifts along a *canonicalised* perpendicular, so a group's anti-parallel members
 * (gravity ↓ vs normal ↑) end up on opposite sides rather than collapsing together.
 */
export function collinearLaneOffsets(forces: AppliedForce[]): number[] {
  const dirs = forces.map((f) => {
    const m = Math.hypot(f.vector.x, f.vector.y)
    return m > 1e-6 ? { x: f.vector.x / m, y: f.vector.y / m } : null
  })
  const offsets = new Array(forces.length).fill(0)
  const done = new Array(forces.length).fill(false)
  for (let i = 0; i < forces.length; i++) {
    if (done[i] || !dirs[i]) continue
    const group = [i]
    done[i] = true
    for (let j = i + 1; j < forces.length; j++) {
      if (done[j] || !dirs[j]) continue
      // Collinear ⇔ the 2-D cross product of the unit directions is ~0 (parallel or
      // anti-parallel both qualify — they share the same line of action).
      const cross = dirs[i]!.x * dirs[j]!.y - dirs[i]!.y * dirs[j]!.x
      if (Math.abs(cross) < 1e-3) {
        group.push(j)
        done[j] = true
      }
    }
    if (group.length < 2) continue
    group.forEach((idx, k) => {
      offsets[idx] = (k - (group.length - 1) / 2) * LANE_SPACING
    })
  }
  return offsets
}

/**
 * Free-body diagram from an explicit position + force list, so it can be drawn
 * from a live ball or from a recorded sample (scrub replay, #4). Same two views
 * as `drawFreeBody`. `pseudo` is the fictitious force −m·a_frame to add when
 * viewing from a non-inertial reference frame (#3): a dashed inertial-coloured
 * arrow in 'components', folded into the sum in 'resultant'.
 */
export function drawFreeBodyAt(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  position: Vec2,
  forces: AppliedForce[],
  view: ForceView = 'components',
  pseudo?: Vec2,
): void {
  const pxPerN = cam.scale * FORCE_PX_PER_N
  if (view === 'resultant') {
    const net = forces.reduce((s, f) => add(s, f.vector), pseudo ? { ...pseudo } : vec(0, 0))
    drawVector(ctx, cam, position, net, pxPerN, css('--color-vec-net'), { width: FORCE_WIDTH })
    return
  }
  // Collinear forces (e.g. gravity down + normal up) draw over each other; spread
  // each such group into parallel lanes so every arrow stays visible.
  const lanes = collinearLaneOffsets(forces)
  forces.forEach((f, i) => {
    // Contact-derived forces carry an application-point offset (`at`); body
    // forces act at the centre. A dot marks the point each arrow acts from.
    const origin = f.at ? add(position, f.at) : position
    drawVector(ctx, cam, origin, f.vector, pxPerN, css(FORCE_VAR[f.kind]), {
      originDot: true,
      width: FORCE_WIDTH,
      perpPx: lanes[i],
    })
  })
  // Fictitious force (−m·a_frame), acting at the centre, drawn dashed so it reads
  // as a pseudo-force rather than a real one.
  if (pseudo) {
    drawVector(ctx, cam, position, pseudo, pxPerN, css('--color-vec-inertial'), {
      originDot: true,
      width: FORCE_WIDTH,
      dash: true,
    })
  }
}

/** Force kinds present on any of the balls, in the canonical FBD order. */
export function presentForceKinds(balls: Ball[]): ForceKind[] {
  const seen = new Set<ForceKind>()
  for (const b of balls) for (const f of b.appliedForces) seen.add(f.kind)
  return FORCE_ORDER.filter((k) => seen.has(k))
}

/**
 * Small legend (top-right of the canvas) mapping each force colour to its name,
 * so the free-body arrows are readable. Matches the active view: in 'components'
 * it lists the kinds actually present; in 'resultant' it shows only 合力. No-op
 * when there are no forces to show.
 */
export function drawForceLegend(
  ctx: CanvasRenderingContext2D,
  screenW: number,
  kinds: ForceKind[],
  view: ForceView = 'components',
  /** Top edge of the box (px). Pushed down in immersive mode so the floating
   *  exit-fullscreen button in the top-right corner doesn't overlap it. */
  top = 8,
): void {
  if (kinds.length === 0) return
  const rows =
    view === 'resultant'
      ? [{ label: '合力', color: css('--color-vec-net') }]
      : kinds.map((k) => ({ label: FORCE_LABEL[k], color: css(FORCE_VAR[k]) }))

  ctx.save()
  ctx.font = '11px system-ui, sans-serif'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  const swatch = 14
  const padX = 8
  const gap = 6
  const rowH = 16
  const textW = Math.max(...rows.map((r) => ctx.measureText(r.label).width))
  const boxW = padX + swatch + gap + textW + padX
  const boxH = padX + rows.length * rowH
  const bx = screenW - boxW - 8
  const by = top

  ctx.fillStyle = 'rgba(255,255,255,0.88)'
  roundRectPath(ctx, bx, by, boxW, boxH, 6)
  ctx.fill()
  ctx.strokeStyle = 'rgba(148,163,184,0.6)'
  ctx.lineWidth = 1
  ctx.stroke()

  rows.forEach((r, i) => {
    const cy = by + padX / 2 + rowH * i + rowH / 2
    ctx.strokeStyle = r.color
    ctx.lineWidth = 2.5
    ctx.beginPath()
    ctx.moveTo(bx + padX, cy)
    ctx.lineTo(bx + padX + swatch, cy)
    ctx.stroke()
    ctx.fillStyle = '#0f172a'
    ctx.fillText(r.label, bx + padX + swatch + gap, cy)
  })
  ctx.restore()
}

/**
 * Elapsed-time HUD: a small "t = 12.34 s" pill centred at the top of the canvas.
 * During a run the only time signal used to be the chart x-axis, but the player's
 * eyes are on the canvas, so this puts the clock right where they're looking. It's
 * a fundamental, free observable (unlike the paid timeline scrubber), so it's
 * always drawn. `time` is whatever moment the canvas depicts — the live
 * `world.time`, or the scrubbed sample's time while reviewing a stopped run, so the
 * readout always matches the bodies/ghosts on screen. Pushed down in immersive
 * mode to clear the top-edge banner grip + corner buttons.
 */
export function drawTimeHud(
  ctx: CanvasRenderingContext2D,
  screenW: number,
  time: number,
  immersive = false,
): void {
  // No "t =" label: the trailing "s" already reads as elapsed time, and the
  // shorter box keeps clear of the top-left toggle chips on narrow canvases.
  const text = `${time.toFixed(2)} s`
  ctx.save()
  ctx.font = '600 13px ui-monospace, "SF Mono", Menlo, monospace'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  const padX = 9
  const boxH = 21
  const textW = ctx.measureText(text).width
  const boxW = textW + padX * 2
  const bx = (screenW - boxW) / 2
  const by = immersive ? 40 : 8

  ctx.fillStyle = 'rgba(255,255,255,0.88)'
  roundRectPath(ctx, bx, by, boxW, boxH, 6)
  ctx.fill()
  ctx.strokeStyle = 'rgba(148,163,184,0.6)'
  ctx.lineWidth = 1
  ctx.stroke()

  ctx.fillStyle = '#334155'
  ctx.fillText(text, screenW / 2, by + boxH / 2 + 0.5)
  ctx.restore()
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

// --- Angle annotations (shared by velocity drag / ruler / editor slope) -------

/** Acute angle (0–90°) a vector makes with the horizontal axis. Pure. */
export function acuteAngleFromHorizontalDeg(v: Vec2): number {
  return (Math.atan2(Math.abs(v.y), Math.abs(v.x)) * 180) / Math.PI
}

/** A two-armed protractor instrument in world coordinates: arms a–vertex–b. */
export interface Protractor {
  vertex: Vec2
  a: Vec2
  b: Vec2
}

/** Interior angle (0–180°) at the vertex between the two arms. Pure. */
export function protractorAngleDeg(p: Protractor): number {
  const u = sub(p.a, p.vertex)
  const w = sub(p.b, p.vertex)
  const lu = length(u)
  const lw = length(w)
  if (lu < 1e-9 || lw < 1e-9) return 0
  const c = (u.x * w.x + u.y * w.y) / (lu * lw)
  return (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI
}

const ANGLE_ARC_R = 26
const ANGLE_LINE_LEN = 40

/**
 * Annotate the angle a world-space vector makes with the horizontal: a short
 * dashed baseline along the vector's x-component direction (+x when vx≈0), an arc
 * between that baseline and the vector, and the acute angle (0–90°) labelled.
 * Display only — used by the initial-velocity drag, the ruler, and editor slopes.
 */
export function drawAngleFromHorizontal(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  originWorld: Vec2,
  vectorWorld: Vec2,
  color = '#475569',
): void {
  if (length(vectorWorld) < 1e-3) return
  const o = cam.toScreen(originWorld)
  // Dashed baseline follows the sign of the x-component so the angle stays acute.
  const signX = vectorWorld.x < 0 ? -1 : 1
  const baseAngle = signX < 0 ? Math.PI : 0
  // Screen y flips, so the vector's screen angle uses −vy.
  const vecAngle = Math.atan2(-vectorWorld.y, vectorWorld.x)
  let diff = vecAngle - baseAngle
  while (diff > Math.PI) diff -= 2 * Math.PI
  while (diff < -Math.PI) diff += 2 * Math.PI

  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = 1.5
  ctx.setLineDash([4, 3])
  ctx.beginPath()
  ctx.moveTo(o.x, o.y)
  ctx.lineTo(o.x + signX * ANGLE_LINE_LEN, o.y)
  ctx.stroke()
  ctx.setLineDash([])

  ctx.beginPath()
  ctx.arc(o.x, o.y, ANGLE_ARC_R, baseAngle, baseAngle + diff, diff < 0)
  ctx.stroke()

  const mid = baseAngle + diff / 2
  const lr = ANGLE_ARC_R + 12
  const lx = o.x + Math.cos(mid) * lr
  const ly = o.y + Math.sin(mid) * lr
  const text = `${Math.round(acuteAngleFromHorizontalDeg(vectorWorld))}°`
  ctx.font = '600 12px system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineWidth = 3
  ctx.strokeStyle = '#ffffff'
  ctx.strokeText(text, lx, ly)
  ctx.fillStyle = color
  ctx.fillText(text, lx, ly)
  ctx.restore()
}

/**
 * Protractor instrument: two arms from a shared vertex, an arc marking the
 * interior angle (0–180°) with its value, plus grab discs at the vertex (filled =
 * translate) and each arm end (hollow = aim). Display only — the player drags the
 * ends to measure on-screen angles.
 */
export function drawProtractor(ctx: CanvasRenderingContext2D, cam: Camera, p: Protractor): void {
  const v = cam.toScreen(p.vertex)
  const a = cam.toScreen(p.a)
  const b = cam.toScreen(p.b)
  const color = '#7c3aed' // violet, distinct from the teal ruler

  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(a.x, a.y)
  ctx.lineTo(v.x, v.y)
  ctx.lineTo(b.x, b.y)
  ctx.stroke()

  // Interior-angle arc at the vertex (the short way between the two arms).
  const aAng = Math.atan2(a.y - v.y, a.x - v.x)
  const bAng = Math.atan2(b.y - v.y, b.x - v.x)
  let diff = bAng - aAng
  while (diff > Math.PI) diff -= 2 * Math.PI
  while (diff < -Math.PI) diff += 2 * Math.PI
  const R = 30
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.arc(v.x, v.y, R, aAng, aAng + diff, diff < 0)
  ctx.stroke()

  const mid = aAng + diff / 2
  const lr = R + 14
  const lx = v.x + Math.cos(mid) * lr
  const ly = v.y + Math.sin(mid) * lr
  const text = `${Math.round(protractorAngleDeg(p))}°`
  ctx.font = '600 13px system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineWidth = 3
  ctx.strokeStyle = '#ffffff'
  ctx.strokeText(text, lx, ly)
  ctx.fillStyle = color
  ctx.fillText(text, lx, ly)

  for (const end of [a, b]) {
    ctx.beginPath()
    ctx.arc(end.x, end.y, 5, 0, Math.PI * 2)
    ctx.fillStyle = '#fff'
    ctx.fill()
    ctx.lineWidth = 2
    ctx.strokeStyle = color
    ctx.stroke()
  }
  ctx.beginPath()
  ctx.arc(v.x, v.y, 6, 0, Math.PI * 2)
  ctx.fillStyle = color
  ctx.fill()
  ctx.lineWidth = 2
  ctx.strokeStyle = '#fff'
  ctx.stroke()
  ctx.restore()
}

// --- Label placement geometry (setup readouts vs. observation arrows) ---------
//
// Pure screen-space geometry so a body's mass/speed readout can be positioned to
// avoid the velocity / acceleration / force arrows drawn from that body (which
// otherwise paint over the arrows, since the readouts draw frontmost) as well as
// the other bodies' readouts. Kept side-effect-free and DOM-free so it is unit
// testable; the renderer feeds it measured boxes + arrow segments.

/** An axis-aligned rectangle in screen pixels (top-left origin, +y down). */
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** A line segment in screen pixels — one drawn observation arrow. */
export interface Seg {
  x1: number
  y1: number
  x2: number
  y2: number
}

/** Which side of its body a readout ended up on. `below` is the unshifted
 *  default (no leader line); the rest are displaced and get a leader. */
export type LabelSide = 'below' | 'above' | 'right' | 'left'

/** A body's on-screen anchor: its centre plus the pixel distance from the centre
 *  to the shape's edge in each direction (a circle's radius, or a polygon's
 *  bounding extents), so a readout can sit just outside the actual shape. */
export interface LabelAnchor {
  cx: number
  cy: number
  top: number
  bottom: number
  side: number
}

/** The chosen box for a readout plus whether it was displaced from the default. */
export interface LabelPlacement {
  rect: Rect
  side: LabelSide
  displaced: boolean
}

/** Signed area of triangle (p, q, r) ×2 — orientation test for segment crossing. */
function orient(px: number, py: number, qx: number, qy: number, rx: number, ry: number): number {
  return (qx - px) * (ry - py) - (qy - py) * (rx - px)
}

/** Whether two open segments a–b and c–d properly straddle (ignores the collinear
 *  touch case, which is immaterial for arrow-vs-box clearance). */
function segmentsCross(
  ax: number, ay: number, bx: number, by: number,
  cx: number, cy: number, dx: number, dy: number,
): boolean {
  const d1 = orient(cx, cy, dx, dy, ax, ay)
  const d2 = orient(cx, cy, dx, dy, bx, by)
  const d3 = orient(ax, ay, bx, by, cx, cy)
  const d4 = orient(ax, ay, bx, by, dx, dy)
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
}

/** Whether a segment intersects (crosses or lies within) an axis-aligned rect. */
export function segmentIntersectsRect(seg: Seg, r: Rect): boolean {
  const inside = (x: number, y: number) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h
  if (inside(seg.x1, seg.y1) || inside(seg.x2, seg.y2)) return true
  const x2 = r.x + r.w
  const y2 = r.y + r.h
  return (
    segmentsCross(seg.x1, seg.y1, seg.x2, seg.y2, r.x, r.y, x2, r.y) ||
    segmentsCross(seg.x1, seg.y1, seg.x2, seg.y2, x2, r.y, x2, y2) ||
    segmentsCross(seg.x1, seg.y1, seg.x2, seg.y2, x2, y2, r.x, y2) ||
    segmentsCross(seg.x1, seg.y1, seg.x2, seg.y2, r.x, y2, r.x, r.y)
  )
}

/** Overlap area of two axis-aligned rects (0 when disjoint). */
export function rectOverlapArea(a: Rect, b: Rect): number {
  const ox = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const oy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  return ox * oy
}

/** Area of `r` falling outside the [0,w]×[0,h] canvas. */
function rectOutsideArea(r: Rect, w: number, h: number): number {
  const iw = Math.max(0, Math.min(r.x + r.w, w) - Math.max(r.x, 0))
  const ih = Math.max(0, Math.min(r.y + r.h, h) - Math.max(r.y, 0))
  return r.w * r.h - iw * ih
}

const LABEL_GAP = 4

/**
 * Choose where to put a body's readout box so it clears the observation arrows
 * (`segments`, from every body) and the already-placed readouts (`placed`), while
 * preferring the familiar spot directly below the body. Candidates fan out around
 * the body — below, to either side, stacked further below, then above — each with
 * a preference bias. The score sums, in descending weight: crossing an arrow
 * (dominant, so arrows win), overlapping a placed box (by area), spilling off the
 * canvas (by area), then the side bias. The lowest score wins; an all-clear body
 * therefore keeps the unshifted `below` spot (no leader) exactly as before.
 */
export function pickLabelPlacement(
  anchor: LabelAnchor,
  bw: number,
  bh: number,
  segments: Seg[],
  placed: Rect[],
  canvasW: number,
  canvasH: number,
): LabelPlacement {
  const { cx, cy, top, bottom, side } = anchor
  const below = cy + bottom + LABEL_GAP
  const step = bh + LABEL_GAP
  const candidates: { rect: Rect; side: LabelSide; bias: number; displaced: boolean }[] = [
    { rect: { x: cx - bw / 2, y: below, w: bw, h: bh }, side: 'below', bias: 0, displaced: false },
    { rect: { x: cx + side + LABEL_GAP, y: cy - bh / 2, w: bw, h: bh }, side: 'right', bias: 30, displaced: true },
    { rect: { x: cx - side - LABEL_GAP - bw, y: cy - bh / 2, w: bw, h: bh }, side: 'left', bias: 30, displaced: true },
    { rect: { x: cx - bw / 2, y: below + step, w: bw, h: bh }, side: 'below', bias: 50, displaced: true },
    { rect: { x: cx - bw / 2, y: cy - top - LABEL_GAP - bh, w: bw, h: bh }, side: 'above', bias: 60, displaced: true },
    { rect: { x: cx - bw / 2, y: below + 2 * step, w: bw, h: bh }, side: 'below', bias: 70, displaced: true },
  ]

  const SEG_PENALTY = 1e6
  let best = candidates[0]
  let bestScore = Infinity
  for (const c of candidates) {
    let score = c.bias
    for (const s of segments) if (segmentIntersectsRect(s, c.rect)) score += SEG_PENALTY
    for (const p of placed) score += rectOverlapArea(c.rect, p)
    score += rectOutsideArea(c.rect, canvasW, canvasH) * 3
    if (score < bestScore) {
      bestScore = score
      best = c
    }
  }
  return { rect: best.rect, side: best.side, displaced: best.displaced }
}
