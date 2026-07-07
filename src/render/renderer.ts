import {
  arcSpan,
  bodyEdgeOffset,
  goalAcceptsBall,
  goalState,
  isAdjustableSlope,
  oscillationMultiplier,
  orderedWaypoints,
  slopeFree,
  slopePivot,
  sub,
  type AppliedForce,
  type Arc,
  type Attractor,
  type Ball,
  type Charge,
  type ConstantForce,
  type FieldZone,
  type FluidZone,
  type GoalState,
  type Rope,
  type RopePoint,
  type Slope,
  type Spring,
  type SpringEnd,
  type StaticBody,
  type TetherConstraint,
  type Vec2,
  type Wall,
  type Waypoint,
  type World,
} from '@/engine'
import type { CameraFrame, Observation, Range2 } from '@/stages'
import { makeCamera, type Camera } from './camera'
import {
  ACC_PX_PER_MSS,
  drawAcceleration,
  drawAccelerationAt,
  drawAngleFromHorizontal,
  drawForceLegend,
  drawFreeBody,
  drawFreeBodyAt,
  drawProtractor,
  drawTimeHud,
  drawVelocity,
  drawVelocityAt,
  FORCE_PX_PER_N,
  type ForceView,
  type LabelAnchor,
  pickLabelPlacement,
  type Protractor,
  presentForceKinds,
  type Rect,
  type Seg,
  velocityHandleWorld,
  VEL_WORLD_PER_MS,
} from './overlays'

const COLORS = {
  bg: '#f8fafc',
  grid: '#e2e8f0',
  axis: '#94a3b8',
  axisLabel: '#64748b',
  origin: '#64748b',
  wall: '#475569',
  slope: '#475569',
  // Adjustable slope (可変斜面): a teal accent so the player reads it as interactive,
  // a pinned pivot dot, and a hollow grab disc on the draggable free end.
  slopeAdjustable: '#0d9488',
  slopeAdjustableHighlight: '#2dd4bf',
  slopePivot: '#0f766e',
  // Curved ramp/bowl: the same slate as walls/slopes (it's a solid surface), with
  // short ticks on the solid side.
  arc: '#475569',
  goalFill: 'rgba(34,197,94,0.18)',
  goalStroke: '#22c55e',
  goalTooFastFill: 'rgba(245,158,11,0.20)',
  goalTooFastStroke: '#f59e0b',
  goalTooSlowFill: 'rgba(59,130,246,0.18)',
  goalTooSlowStroke: '#3b82f6',
  goalLabel: '#15803d',
  hazardFill: 'rgba(244,63,94,0.16)',
  hazardStroke: '#e11d48',
  hazardLabel: '#be123c',
  // Breakable wall: a masonry look distinct from the slate of a solid wall.
  brickFill: '#b45309',
  brickMortar: 'rgba(255,255,255,0.45)',
  brickLabel: '#fffbeb',
  brokenStroke: 'rgba(148,163,184,0.7)',
  // Waypoint gates: violet, brightening when one is the next to pass; green once passed.
  waypointFill: 'rgba(124,58,237,0.10)',
  waypointStroke: '#a78bfa',
  waypointNextStroke: '#7c3aed',
  waypointDoneFill: 'rgba(34,197,94,0.12)',
  waypointDoneStroke: '#22c55e',
  // Spring/connector: a coil drawn as a zigzag, with a peg at each fixed anchor.
  spring: '#db2777',
  springHighlight: '#f472b6',
  anchor: '#475569',
  // Rope/inextensible connector: a taut line (slight catenary sag when slack).
  rope: '#92400e',
  ropeHighlight: '#d97706',
  // Constant-force tether (定力装置): a taut string from the body to a puller glyph.
  constantForce: '#c026d3',
  constantForceHighlight: '#e879f9',
  // Rigid rod (fixed-length joint): a solid steel bar with pin joints at the ends.
  rod: '#475569',
  rodHighlight: '#0ea5e9',
  rodJoint: '#1e293b',
  // Fixed pulley wheel the rope routes over.
  pulley: '#64748b',
  // Attractor: a central-force source (planet/star) with a faint field halo.
  attractor: '#4338ca',
  attractorCore: '#312e81',
  attractorHalo: 'rgba(99,102,241,0.18)',
  attractorRing: 'rgba(99,102,241,0.5)',
  // Fluid zone: a translucent body of water with a wavy surface line.
  fluidFill: 'rgba(56,189,248,0.22)',
  fluidSurface: 'rgba(2,132,199,0.8)',
  fluidLabel: '#0369a1',
  // Point charge: positive red (+), negative blue (−), each with a faint field halo.
  chargePos: '#dc2626',
  chargeNeg: '#2563eb',
  chargeHaloPos: 'rgba(220,38,38,0.16)',
  chargeHaloNeg: 'rgba(37,99,235,0.16)',
  chargeGlyph: '#ffffff',
  // Uniform fields (global): faint E-field arrows and B-field ⊙/⊗ symbols tiled
  // across the background so the player sees the field filling all space.
  eFieldArrow: 'rgba(220,38,38,0.30)',
  bFieldSymbol: 'rgba(124,58,237,0.34)',
  // Field zones (rectangular, authored): a tinted rectangle + dashed border, with
  // the same E arrows / B symbols clipped inside it (animated by the oscillation).
  fieldZoneFill: 'rgba(124,58,237,0.07)',
  fieldZoneBorder: 'rgba(124,58,237,0.5)',
  fieldZoneLabel: '#6d28d9',
  ball: '#0f172a',
  ballReached: '#16a34a',
  ballFailed: '#e11d48',
  // Clear-celebration burst: expanding green rings + gold confetti sparks.
  clearBurst: '#22c55e',
  clearSpark: '#fde047',
  // Movable-pulley rim/hub so a pulley ball reads as ◎, distinct from a plain ball.
  pulleyBall: '#f1f5f9',
  actualPath: '#0ea5e9',
  // Strobe ghosts: equally-time-spaced echoes of the ball along its path.
  strobe: 'rgba(14,165,233,0.35)',
  strobeStroke: 'rgba(14,165,233,0.7)',
  // Scrub ghost: a highlighted echo of the ball at the scrubbed time (A-2).
  scrubFill: 'rgba(99,102,241,0.28)',
  scrubStroke: '#6366f1',
  // Ruler: a teal measurement segment with grabbable endpoints (A-5).
  ruler: '#0d9488',
  rulerEnd: '#0f766e',
  predictedPath: '#a855f7',
  handle: '#6366f1',
  handleGuide: 'rgba(99,102,241,0.55)',
  selectedRing: '#6366f1',
  hintBg: 'rgba(15,23,42,0.92)',
  hintText: '#f8fafc',
  placementFill: 'rgba(56,189,248,0.14)',
  placementStroke: 'rgba(14,165,233,0.6)',
  placementLabel: '#0284c7',
}

/** Per-ball trajectory colours, cycled by ball index so each point mass's trail
 *  is distinguishable when several balls (or movable pulleys) are in the scene. */
const TRAIL_COLORS = ['#0ea5e9', '#f97316', '#a855f7', '#10b981', '#eab308', '#ec4899']

/** `#rrggbb` → `rgba(r,g,b,a)` so a per-ball trail colour can tint its strobe. */
function hexA(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`
}

/**
 * Ball fill shaded by mass: heavier balls draw darker, lighter balls lighter, so
 * relative mass reads at a glance without opening the inspector. A slate-blue hue
 * whose lightness ramps from ~60% (light, at MASS_SHADE_LO kg) down to ~26%
 * (dark, at MASS_SHADE_HI kg), clamped outside that band. Display only — does not
 * apply to the reached (green) / failed (red) states.
 */
const MASS_SHADE_LO = 0.3
const MASS_SHADE_HI = 8
function ballFill(mass: number): string {
  const t = Math.max(0, Math.min(1, (mass - MASS_SHADE_LO) / (MASS_SHADE_HI - MASS_SHADE_LO)))
  return `hsl(217 32% ${(60 - t * 34).toFixed(1)}%)`
}

/** Whether a ball carries a (convex) polygon collision outline. */
function hasPolygon(ball: Ball): boolean {
  return !!ball.shape && ball.shape.length >= 3
}

/** Friendly display name for a body in a multi-body stage: ボールN for circles,
 *  多角形N for polygon bodies, each numbered within its own kind (so a mixed stage
 *  reads ボール1 / 多角形1 / 多角形2 …, matching each body's trail colour by index). */
export function bodyLabel(balls: Pick<Ball, 'shape'>[], index: number): string {
  const isPoly = (b: Pick<Ball, 'shape'>) => !!b.shape && b.shape.length >= 3
  const poly = isPoly(balls[index])
  let k = 0
  for (let i = 0; i <= index; i++) if (isPoly(balls[i]) === poly) k++
  return poly ? `多角形${k}` : `ボール${k}`
}

/** Trace a polygon outline (centre + offsets) into the current path, in screen
 *  space, around an arbitrary world centre. Caller fills / strokes. Used for the
 *  live body, its strobe echoes and its scrub ghost so all three show the real
 *  shape rather than the bounding circle. */
function tracePolygonAt(ctx: CanvasRenderingContext2D, cam: Camera, center: Vec2, shape: Vec2[]): void {
  ctx.beginPath()
  for (let k = 0; k < shape.length; k++) {
    const p = cam.toScreen({ x: center.x + shape[k].x, y: center.y + shape[k].y })
    if (k === 0) ctx.moveTo(p.x, p.y)
    else ctx.lineTo(p.x, p.y)
  }
  ctx.closePath()
}

/** Trace a polygon ball's outline at its current position. Assumes `hasPolygon(ball)`. */
function tracePolygon(ctx: CanvasRenderingContext2D, cam: Camera, ball: Ball): void {
  tracePolygonAt(ctx, cam, ball.position, ball.shape as Vec2[])
}

/** How long the clear-celebration burst plays, in seconds. The run is not
 *  stopped by a clear; this flourish just marks the moment it happened. */
export const CLEAR_BURST_DURATION = 1.4

/** How long the hazard / crash explosion plays, in seconds (#4). */
export const HAZARD_BURST_DURATION = 1.2

/** How long a snapped rope's dangle-and-fade animation plays, in seconds (#5). */
export const ROPE_BREAK_DURATION = 1.8

/** How long a shattered wall's flying-debris animation plays, in seconds (#6). */
export const WALL_SHATTER_DURATION = 1.2

/** One recorded sample previewed by the timeline scrub (A-2). Decoupled from the
 *  store's Sample so the renderer stays free of state imports. */
export interface ScrubPreview {
  position: Vec2
  velocity: Vec2
  acceleration: Vec2
  /** Recorded free-body forces at this sample, for the scrub FBD (#4). */
  forces?: AppliedForce[]
  t: number
}

export interface RenderOptions {
  frame: CameraFrame
  observation: Observation
  /** Per-overlay visibility (player toggles). Undefined = all visible. */
  overlays?: { velocity: boolean; acceleration: boolean; force: boolean }
  /**
   * Per-object display overrides, keyed by ball id. Each value is a *visible*
   * boolean that, when set, wins over that ball's author flag (`hideAnnotations`):
   * it shows/hides the label and all overlay vectors together. Composed with the
   * global `overlays` gates and `setupLabels`. Undefined = pure author defaults.
   */
  ballDisplay?: Record<string, boolean>
  /** Free-body view: individual component forces vs. the resultant. Default
   *  'components'. Only applies when the force overlay is shown. */
  forceView?: ForceView
  /** Recorded ball trajectory (drawn as a faint trail). Single focused ball;
   *  also feeds the strobe/scrub. For multi-body trails use `trails`. */
  actualPath?: Vec2[]
  /** Per-ball recorded trajectories (one polyline each), drawn when present and
   *  `showTrajectory` is on. Lets every point mass / movable pulley show a trail. */
  trails?: Vec2[][]
  /** Whether to draw trajectory trails at all (player/editor toggle). Default true. */
  showTrajectory?: boolean
  /** Whether to draw the background coordinate grid (5 m gridlines + origin axes
   *  + coordinate tick labels). Player toggle. Default true. */
  showGrid?: boolean
  /** Draw equally-time-spaced strobe ghosts along `actualPath` (A-3). The path
   *  is sampled one point per fixed step, so a fixed index stride = fixed time. */
  strobe?: boolean
  /** Reference-frame velocity to subtract from the velocity overlay (A-4). */
  referenceVelocity?: Vec2
  /** Reference-frame acceleration to subtract from the acceleration overlay. */
  referenceAcceleration?: Vec2
  /** Timeline-scrub preview (A-2): a ghost per ball at the scrubbed sample with its
   *  velocity/acceleration/force vectors (index parallel to world.balls). Covers
   *  every body (#5) and replays the recorded forces (#4). */
  scrubSamples?: ScrubPreview[]
  /** Measurement ruler segment (A-5), in world coordinates. */
  ruler?: { a: Vec2; b: Vec2 }
  /** Protractor instrument (arms a–vertex–b), in world coordinates. */
  protractor?: Protractor
  /** Angle annotation for the initial-velocity drag: a dashed horizontal baseline
   *  + arc + 0–90° label at `origin` for `vector`. Shown while dragging the tip. */
  velocityAngle?: { origin: Vec2; vector: Vec2 }
  /** Clear-celebration burst: drawn at `origin` (world coords) while `age` (s
   *  since the clear) is within CLEAR_BURST_DURATION. Display only. */
  clearBurst?: { age: number; origin: Vec2 }
  /** Hazard / crash explosion (#4): a violent red-orange burst at `origin` (world
   *  coords) while `age` (s since the failure) is within HAZARD_BURST_DURATION. */
  failBurst?: { age: number; origin: Vec2 }
  /** Snapped-rope dangle animations (#5), one per broken rope (by id). The
   *  renderer resolves each rope's live endpoints and draws the severed ends
   *  swinging + fading while `age` < ROPE_BREAK_DURATION. */
  ropeBreaks?: { id: string; age: number }[]
  /** Shattered-wall debris (#6): fragments flung from `origin` along `dir` (world
   *  coords) while `age` < WALL_SHATTER_DURATION. */
  wallBreaks?: { age: number; origin: Vec2; dir: Vec2 }[]
  /** Player-drawn predicted trajectory (dashed). */
  predictedPath?: Vec2[]
  /** Highlight the allowed initial-placement region (light blue shaded box). */
  placementRange?: Range2
  /** Tether bounds on the selected ball's placement (drawn while editing its initial
   *  position): a rope's reachable disk / a rigid rod's circle, so the player sees
   *  where the distance constraint lets the ball go. */
  placementTethers?: TetherConstraint[]
  /** Show a grab ring on the ball (initial-position editing is available). */
  editingPosition?: boolean
  /** Show the velocity arrow-tip grab handle (initial-velocity editing). */
  editingVelocity?: boolean
  /** A coordinate readout pinned near a world point while dragging. */
  dragHint?: { world: Vec2; text: string } | null
  /** Id of the ball the editor acts on; drawn with a selection ring when there
   *  is more than one ball. Editing handles target this ball. */
  selectedBallId?: string | null
  /** Id of the spring to highlight (editor selection). */
  selectedSpringId?: string | null
  /** Id of the rope to highlight (editor selection). */
  selectedRopeId?: string | null
  /** Id of the field zone to highlight (editor selection / `fieldZone` lever). */
  selectedFieldZoneId?: string | null
  /** Id of the constant-force device to highlight (selection / 定力装置 lever). */
  selectedConstantForceId?: string | null
  /** Id of the adjustable slope to highlight (selection / `slopeAngle` lever). */
  selectedSlopeId?: string | null
  /** Whether the player owns the `slopeAngle` lever — gates the adjustable-slope drag
   *  handle (a ○ on the free end). The angle readout always shows on adjustable slopes. */
  slopeAngleEditable?: boolean
  /** Before a run (status idle): annotate each ball with its mass and initial
   *  speed, so the player can read the setup at a glance. Hidden once running. */
  setupLabels?: boolean
  /** Immersive (fullscreen) mode: a floating exit-fullscreen button sits in the
   *  top-right corner, so the force legend is pushed down to clear it. */
  immersive?: boolean
}

/** A representative on-scene point for a static body, used to anchor the
 *  relative-velocity arrow drawn when a ball reference frame is active. */
function staticAnchor(s: StaticBody): Vec2 {
  if (s.type === 'slope') return { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 }
  if (s.type === 'arc') {
    const mid = s.startAngle + arcSpan(s.startAngle, s.endAngle) / 2
    return { x: s.position.x + s.radius * Math.cos(mid), y: s.position.y + s.radius * Math.sin(mid) }
  }
  return s.position
}

/**
 * Reference-frame cue (#7): when viewing from a ball's frame, the ground and
 * everything attached to it moves at −v_ref. Draw that relative velocity on each
 * static body so the player sees the scenery stream past the chosen ball. No-op
 * in the ground frame (refVel ≈ 0). Display-only.
 */
function drawSceneRelativeVelocity(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  world: World,
  refVel: Vec2,
): void {
  if (Math.hypot(refVel.x, refVel.y) < 0.05) return
  const rel = { x: -refVel.x, y: -refVel.y }
  for (const s of world.statics) drawVelocityAt(ctx, cam, staticAnchor(s), rel)
}

/**
 * Draw the entire world for one frame. Pure with respect to `world` — it only
 * reads state and paints. Handles HiDPI by reading the canvas's backing size.
 */
export function renderWorld(
  ctx: CanvasRenderingContext2D,
  world: World,
  opts: RenderOptions,
): void {
  const canvas = ctx.canvas
  const w = canvas.clientWidth
  const h = canvas.clientHeight
  const cam = makeCamera(opts.frame, w, h)

  ctx.clearRect(0, 0, w, h)
  ctx.fillStyle = COLORS.bg
  ctx.fillRect(0, 0, w, h)

  if (opts.showGrid ?? true) drawGrid(ctx, opts.frame, cam, w, h)

  // Uniform electric / magnetic fields fill all space — a faint background tiling.
  drawUniformFields(ctx, world, w, h)

  // Allowed initial-placement region (under everything else).
  if (opts.placementRange) drawPlacementRange(ctx, cam, opts.placementRange)
  if (opts.placementTethers) for (const t of opts.placementTethers) drawTetherRange(ctx, cam, t)

  // Trajectories (under the bodies).
  if (opts.predictedPath && opts.predictedPath.length > 1) {
    drawPolyline(ctx, cam, opts.predictedPath, COLORS.predictedPath, 2.5, [7, 5])
  }
  // Recorded trails. With per-ball `trails` each point mass gets its own coloured
  // line; otherwise fall back to the single focused-ball `actualPath`. The toggle
  // (default on) hides them when the trails get in the way.
  const showTraj = opts.showTrajectory ?? true
  if (showTraj) {
    if (opts.trails && opts.trails.length > 0) {
      opts.trails.forEach((pts, i) => {
        if (pts.length > 1) drawPolyline(ctx, cam, pts, TRAIL_COLORS[i % TRAIL_COLORS.length], 2, null)
      })
    } else if (opts.actualPath && opts.actualPath.length > 1) {
      drawPolyline(ctx, cam, opts.actualPath, COLORS.actualPath, 2, null)
    }
  }
  // Strobe (A-3): equal-time ghosts. With per-ball trails every body gets its own
  // strobe, tinted to match its trail colour so multiple bodies stay distinct;
  // otherwise fall back to the single focused-ball path.
  if (opts.strobe) {
    if (opts.trails && opts.trails.length > 0) {
      opts.trails.forEach((pts, i) => {
        if (pts.length <= 1) return
        const col = TRAIL_COLORS[i % TRAIL_COLORS.length]
        drawStrobe(ctx, cam, pts, world.balls[i]?.radius ?? 0.3, hexA(col, 0.3), hexA(col, 0.7), world.balls[i]?.shape)
      })
    } else if (opts.actualPath && opts.actualPath.length > 1) {
      drawStrobe(ctx, cam, opts.actualPath, world.balls[0]?.radius ?? 0.3, undefined, undefined, world.balls[0]?.shape)
    }
  }

  // Waypoint pass-order state, so each gate can be numbered and the next one
  // (and the already-passed ones) highlighted.
  const gates = orderedWaypoints(world.statics)
  const reachedGates = new Set(world.reachedWaypoints ?? [])
  const nextGateId = gates.find((g) => !reachedGates.has(g.id))?.id

  // Static bodies.
  for (const s of world.statics) {
    if (s.type === 'wall') {
      drawWall(ctx, cam, s)
    } else if (s.type === 'slope') {
      drawSlope(ctx, cam, s, s.id === opts.selectedSlopeId, opts.slopeAngleEditable ?? false)
    } else if (s.type === 'goal') {
      const tl = cam.toScreen({ x: s.position.x - s.half.x, y: s.position.y + s.half.y })
      const gw = cam.px(s.half.x * 2)
      const gh = cam.px(s.half.y * 2)

      // Worst-case state across balls so the player gets immediate feedback:
      // arriving too fast turns it amber, too slow blue (tooFast wins if both).
      // Only balls this goal accepts count — a non-target ball passing through a
      // restricted goal must not colour it as if it were clearing.
      let state: GoalState = 'none'
      for (const ball of world.balls) {
        if (!goalAcceptsBall(s, ball)) continue
        const st = goalState(ball, s)
        if (st === 'tooFast') state = 'tooFast'
        else if (st === 'tooSlow' && state !== 'tooFast') state = 'tooSlow'
        else if (st === 'satisfied' && state === 'none') state = 'satisfied'
      }
      const fill =
        state === 'tooFast'
          ? COLORS.goalTooFastFill
          : state === 'tooSlow'
            ? COLORS.goalTooSlowFill
            : COLORS.goalFill
      const stroke =
        state === 'tooFast'
          ? COLORS.goalTooFastStroke
          : state === 'tooSlow'
            ? COLORS.goalTooSlowStroke
            : COLORS.goalStroke

      ctx.fillStyle = fill
      ctx.fillRect(tl.x, tl.y, gw, gh)
      ctx.strokeStyle = stroke
      ctx.lineWidth = 2
      ctx.setLineDash([6, 4])
      ctx.strokeRect(tl.x, tl.y, gw, gh)
      ctx.setLineDash([])

      // Speed- and time-window labels above the goal, stacked (speed nearest the
      // goal, time above it). When both windows are set both lines are shown. A
      // restricted goal (targetBalls) also names the ball(s) that may clear it, on
      // the topmost line, so a multi-ball stage shows which ball goes where.
      const targetLabel =
        s.targetBalls && s.targetBalls.length
          ? `→ ${s.targetBalls
              .map((id) => {
                const idx = world.balls.findIndex((b) => b.id === id)
                return idx >= 0 ? bodyLabel(world.balls, idx) : id
              })
              .join('・')}`
          : null
      const labels = [
        targetLabel,
        timeWindowLabel(s.minTime, s.maxTime),
        speedWindowLabel(s.minSpeed, s.maxSpeed),
      ].filter((l): l is string => l != null)
      if (labels.length) {
        ctx.fillStyle = state === 'none' || state === 'satisfied' ? COLORS.goalLabel : stroke
        ctx.font = '600 12px system-ui, sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'bottom'
        labels.forEach((text, i) => {
          // Bottom line (last) sits just above the goal; earlier lines stack up.
          ctx.fillText(text, tl.x + gw / 2, tl.y - 4 - (labels.length - 1 - i) * 14)
        })
      }
    } else if (s.type === 'hazard') {
      drawHazard(ctx, cam, s.position, s.half)
    } else if (s.type === 'waypoint') {
      const order = gates.indexOf(s) + 1
      drawWaypoint(ctx, cam, s, order, reachedGates.has(s.id), s.id === nextGateId)
    } else if (s.type === 'attractor') {
      drawAttractor(ctx, cam, s)
    } else if (s.type === 'fluid') {
      drawFluid(ctx, cam, s)
    } else if (s.type === 'charge') {
      drawCharge(ctx, cam, s)
    } else if (s.type === 'arc') {
      drawArc(ctx, cam, s)
    } else if (s.type === 'field') {
      drawFieldZone(ctx, cam, s, world.time, s.id === opts.selectedFieldZoneId)
    }
  }

  drawOrigin(ctx, cam)

  // Spring connectors (under the balls so the ball circles sit on top of the coil ends).
  for (const sp of world.springs ?? []) drawSpring(ctx, cam, world, sp, sp.id === opts.selectedSpringId)
  for (const r of world.ropes ?? []) drawRope(ctx, cam, world, r, r.id === opts.selectedRopeId)
  for (const cf of world.constantForces ?? [])
    drawConstantForce(ctx, cam, world, cf, cf.id === opts.selectedConstantForceId)

  // Balls a movable pulley routes a rope over: drawn as ◎ (an inner ring + hub)
  // so a load-bearing pulley is distinct from a plain ball.
  const pulleyBallIds = movablePulleyBallIds(world)

  // Balls. With more than one ball, ring the selected one so the player can see
  // which body the editor panel / handles act on (single-ball stages unchanged).
  for (let i = 0; i < world.balls.length; i++) {
    const ball = world.balls[i]
    const c = cam.toScreen(ball.position)
    const r = cam.px(ball.radius)
    const poly = hasPolygon(ball)
    if (opts.selectedBallId != null && ball.id === opts.selectedBallId && world.balls.length > 1) {
      ctx.strokeStyle = COLORS.selectedRing
      ctx.lineWidth = 2
      if (poly) {
        tracePolygon(ctx, cam, ball)
      } else {
        ctx.beginPath()
        ctx.arc(c.x, c.y, r + 4, 0, Math.PI * 2)
      }
      ctx.stroke()
    }
    if (poly) tracePolygon(ctx, cam, ball)
    else {
      ctx.beginPath()
      ctx.arc(c.x, c.y, r, 0, Math.PI * 2)
    }
    // Mass-shaded fill (heavier = darker) unless the run has reached/failed.
    ctx.fillStyle = world.failed
      ? COLORS.ballFailed
      : world.reachedGoal
        ? COLORS.ballReached
        : ballFill(ball.mass)
    ctx.fill()
    // ◎: a concentric rim + hub marks this ball as a movable pulley wheel (circles only).
    if (!poly && ball.id != null && pulleyBallIds.has(ball.id)) {
      ctx.strokeStyle = COLORS.pulleyBall
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.arc(c.x, c.y, r * 0.62, 0, Math.PI * 2)
      ctx.stroke()
      ctx.fillStyle = COLORS.pulleyBall
      ctx.beginPath()
      ctx.arc(c.x, c.y, Math.max(1.2, r * 0.16), 0, Math.PI * 2)
      ctx.fill()
    }
    // Charge badge at the ball's upper-right (outside the body so it never sits
    // under the observation vectors): red + for positive, blue − for negative.
    if (ball.charge != null && ball.charge !== 0) drawBallCharge(ctx, c, r, ball.charge)
  }

  // Observation overlays (gated by unlocked level AND player visibility toggles).
  const ov = opts.overlays ?? { velocity: true, acceleration: true, force: true }
  const showForce = opts.observation.force && ov.force
  const showAcc = opts.observation.acceleration && ov.acceleration
  const showVel = opts.observation.velocity && ov.velocity
  const forceView = opts.forceView ?? 'components'
  // Reference-frame scenery cue (#7): in a ball's frame the static world streams
  // past at −v_ref. Drawn behind the ball arrows so the bodies stay on top.
  if (showVel && opts.referenceVelocity) {
    drawSceneRelativeVelocity(ctx, cam, world, opts.referenceVelocity)
  }
  // In a non-inertial (accelerating ball) reference frame, the free-body diagram
  // gains a fictitious force −m·a_frame on each body (#3). a_frame is the chosen
  // ball's acceleration, already supplied as opts.referenceAcceleration. No
  // rotation ⇒ translational pseudo-force only (no centrifugal / Coriolis).
  const aFrame = opts.referenceAcceleration
  const inertial = !!aFrame && Math.hypot(aFrame.x, aFrame.y) > 1e-3
  for (const ball of world.balls) {
    // Per-object visibility: the body's overlays draw only when globally on AND
    // this body is effectively visible (live override wins over the author flag;
    // absent both ⇒ visible, so unflagged balls are unchanged).
    const shown = opts.ballDisplay?.[ball.id] ?? !ball.hideAnnotations
    // Draw thickest → thinnest so overlapping arrows stay legible: acceleration
    // (widest) at the back, then force, then velocity (narrowest) on top, where a
    // thin arrow is never fully hidden behind a thick one. Velocity/acceleration
    // take the reference frame; the force diagram adds the pseudo-force above.
    if (showAcc && shown) drawAcceleration(ctx, cam, ball, opts.referenceAcceleration)
    if (showForce && shown) {
      const pseudo =
        inertial && aFrame ? { x: -aFrame.x * ball.mass, y: -aFrame.y * ball.mass } : undefined
      drawFreeBody(ctx, cam, ball, forceView, pseudo)
    }
    if (showVel && shown) drawVelocity(ctx, cam, ball, opts.referenceVelocity)
  }
  // Legend for the free-body diagram (names each force colour); add 慣性力 when
  // the pseudo-force is on screen.
  if (showForce) {
    const kinds = presentForceKinds(world.balls)
    if (inertial && !kinds.includes('inertial')) kinds.push('inertial')
    drawForceLegend(ctx, w, kinds, forceView, opts.immersive ? 48 : 8)
  }

  // Clear-celebration burst: marks the spot a run cleared the goal, on top of the
  // bodies. The run is not stopped by a clear (the player keeps watching).
  if (opts.clearBurst && opts.clearBurst.age <= CLEAR_BURST_DURATION) {
    drawClearBurst(ctx, cam, opts.clearBurst.origin, opts.clearBurst.age)
  }

  // Shattered-wall debris (#6): fragments flying from the impact point along the
  // ball's motion. Over the (now dashed-outline) broken wall.
  if (opts.wallBreaks) {
    for (const wb of opts.wallBreaks) {
      if (wb.age <= WALL_SHATTER_DURATION) drawWallShatter(ctx, cam, wb.origin, wb.dir, wb.age)
    }
  }
  // Snapped-rope dangle (#5): the severed ends swing from their endpoints and
  // fade, instead of the rope just vanishing. Resolves live endpoints by id.
  if (opts.ropeBreaks) {
    for (const rb of opts.ropeBreaks) {
      if (rb.age <= ROPE_BREAK_DURATION) drawRopeBreak(ctx, cam, world, rb.id, rb.age)
    }
  }
  // Hazard / crash explosion (#4): a violent burst at the failure point, on top.
  if (opts.failBurst && opts.failBurst.age <= HAZARD_BURST_DURATION) {
    drawHazardBurst(ctx, cam, opts.failBurst.origin, opts.failBurst.age)
  }

  // Timeline-scrub ghosts (A-2): every ball at the scrubbed moment, on top of the
  // live scene, with its recorded velocity/acceleration/force vectors (#4, #5).
  if (opts.scrubSamples) {
    opts.scrubSamples.forEach((s, i) => {
      const m = world.balls[i]?.mass ?? 1
      const pseudo = inertial && aFrame ? { x: -aFrame.x * m, y: -aFrame.y * m } : undefined
      drawScrubGhost(
        ctx,
        cam,
        s,
        world.balls[i]?.radius ?? 0.3,
        opts.observation,
        ov,
        forceView,
        opts.referenceVelocity,
        opts.referenceAcceleration,
        pseudo,
        world.balls[i]?.shape,
      )
    })
  }

  // Initial-condition editing handles on the selected ball. A null id means the
  // selection was cleared (background click) — show no handles (no balls[0] fallback).
  const target =
    opts.selectedBallId != null
      ? world.balls.find((b) => b.id === opts.selectedBallId)
      : undefined
  if (target) {
    // During setup, always show the initial-velocity arrow on the edited ball —
    // even if the velocity overlay is toggled off — so the player can see and
    // aim the launch direction it is about to be given.
    if (opts.editingVelocity && !showVel) drawVelocity(ctx, cam, target)
    if (opts.editingPosition) drawPositionHandle(ctx, cam, target)
    if (opts.editingVelocity) drawVelocityHandle(ctx, cam, target)
  }
  if (opts.dragHint) drawDragHint(ctx, cam, opts.dragHint)

  // Angle of the initial-velocity vector vs. horizontal, while aiming the launch.
  if (opts.velocityAngle) {
    drawAngleFromHorizontal(ctx, cam, opts.velocityAngle.origin, opts.velocityAngle.vector)
  }

  // Measurement instruments, drawn last so they stay on top.
  if (opts.ruler) drawRuler(ctx, cam, opts.ruler)
  if (opts.protractor) drawProtractor(ctx, cam, opts.protractor)

  // Setup annotations (name + mass + initial speed) before the run, one per ball.
  // Drawn frontmost, so each readout is placed to *avoid* the now-always-on pre-run
  // observation arrows (velocity / acceleration / force) rather than paint over them,
  // with a leader line back to its body when it lands off the default spot below.
  // The name (ボールN, in the trail colour) shows only with more than one ball.
  if (opts.setupLabels) {
    const named = world.balls.length > 1
    const refVel = opts.referenceVelocity ?? { x: 0, y: 0 }
    const refAcc = opts.referenceAcceleration ?? { x: 0, y: 0 }
    const visible = (ball: Ball) => opts.ballDisplay?.[ball.id] ?? !ball.hideAnnotations
    // Screen segments of every visible body's arrows, so a readout avoids all of them.
    const arrowSegs: Seg[] = []
    for (const ball of world.balls) {
      if (!visible(ball)) continue
      const editingVel = !!opts.editingVelocity && ball.id === opts.selectedBallId
      // The edited ball shows its aim arrow even when the velocity overlay is off.
      const includeVel = showVel || editingVel
      const pseudo =
        inertial && aFrame ? { x: -aFrame.x * ball.mass, y: -aFrame.y * ball.mass } : undefined
      arrowSegs.push(
        ...ballOverlaySegments(cam, ball, includeVel, showAcc, showForce, forceView, refVel, refAcc, pseudo),
      )
      // Initial-velocity drag handle: its grab disc sits at the tip inflated to a
      // minimum length (and a ghost guide line runs out to it when the speed is ~0),
      // so avoid the whole ball→handle line plus the disc, not just the raw arrow.
      if (editingVel) {
        const o = cam.toScreen(ball.position)
        const h = cam.toScreen(velocityHandleWorld(ball.position, ball.velocity))
        const dx = h.x - o.x
        const dy = h.y - o.y
        const len = Math.hypot(dx, dy) || 1
        const ext = 8 // handle disc radius (6) + a little margin
        arrowSegs.push({ x1: o.x, y1: o.y, x2: h.x + (dx / len) * ext, y2: h.y + (dy / len) * ext })
      }
    }
    // Measure each readout at its body anchor. The scene is static while idle, so
    // this one-shot layout stays put.
    const measured: MeasuredLabel[] = []
    for (let i = 0; i < world.balls.length; i++) {
      const ball = world.balls[i]
      if (!visible(ball)) continue
      const c = cam.toScreen(ball.position)
      // Distance from the centre to the shape's edge in each screen direction: the
      // radius for a circle; a polygon's screen bounds so the readout sits just
      // outside the actual shape on whichever side it ends up.
      let top = cam.px(ball.radius)
      let bottom = top
      let side = top
      if (hasPolygon(ball)) {
        let minY = Infinity
        let maxY = -Infinity
        let maxX = 0
        for (const v of ball.shape as Vec2[]) {
          const s = cam.toScreen({ x: ball.position.x + v.x, y: ball.position.y + v.y })
          if (s.y < minY) minY = s.y
          if (s.y > maxY) maxY = s.y
          maxX = Math.max(maxX, Math.abs(s.x - c.x))
        }
        top = c.y - minY
        bottom = maxY - c.y
        side = maxX
      }
      const anchor: LabelAnchor = { cx: c.x, cy: c.y, top, bottom, side }
      measured.push(
        measureSetupLabel(
          ctx,
          anchor,
          ball,
          named ? bodyLabel(world.balls, i) : undefined,
          named ? TRAIL_COLORS[i % TRAIL_COLORS.length] : undefined,
        ),
      )
    }
    // Place top-to-bottom so upper labels settle first, each avoiding the arrows
    // and the readouts already laid down. Seed the obstacle list with the drag-hint
    // pill (coordinate panel) a dragged ball carries, so readouts steer clear of it.
    measured.sort((a, b) => a.anchor.cy - b.anchor.cy)
    const placed: Rect[] = opts.dragHint ? [dragHintRect(ctx, cam, opts.dragHint)] : []
    for (const m of measured) {
      const pl = pickLabelPlacement(m.anchor, m.bw, m.bh, arrowSegs, placed, w, h)
      placed.push(pl.rect)
      drawSetupLabel(ctx, m, pl.rect, pl.displaced)
    }
  }

  // Elapsed-time HUD (top centre, frontmost). Shows the moment the canvas depicts:
  // the scrubbed sample's time while reviewing a stopped run (so it matches the
  // ghosts), otherwise the live world.time. Free + always on — unlike the chart
  // axis it sits where the player is already looking during a run.
  const hudTime =
    opts.scrubSamples && opts.scrubSamples.length > 0
      ? opts.scrubSamples[0].t
      : world.time
  drawTimeHud(ctx, w, hudTime, opts.immersive)
}

/**
 * Clear-celebration burst: a short flourish at the spot a run reached the goal —
 * three staggered expanding green rings plus radiating green/gold confetti
 * sparks, all fading out over CLEAR_BURST_DURATION. Sized in screen pixels (a
 * fixed flourish regardless of zoom) and anchored at the world `origin`. The run
 * keeps running through this, so the burst marks the moment without stopping it.
 */
function drawClearBurst(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  origin: Vec2,
  age: number,
): void {
  const t = Math.max(0, Math.min(1, age / CLEAR_BURST_DURATION))
  const c = cam.toScreen(origin)
  ctx.save()

  // Three expanding rings, staggered so they pulse outward in sequence.
  for (let i = 0; i < 3; i++) {
    const phase = (t - i * 0.1) / (1 - i * 0.1)
    if (phase <= 0 || phase >= 1) continue
    ctx.globalAlpha = (1 - phase) * 0.7
    ctx.strokeStyle = COLORS.clearBurst
    ctx.lineWidth = 2.5 * (1 - phase) + 0.5
    ctx.beginPath()
    ctx.arc(c.x, c.y, 6 + phase * 64, 0, Math.PI * 2)
    ctx.stroke()
  }

  // Radiating confetti sparks (alternating green / gold), flying out and fading.
  const ease = 1 - (1 - t) * (1 - t) // easeOutQuad
  const N = 12
  for (let i = 0; i < N; i++) {
    const ang = (i / N) * Math.PI * 2 + 0.4
    const d = 10 + ease * 58
    ctx.globalAlpha = (1 - t) * 0.95
    ctx.fillStyle = i % 2 === 0 ? COLORS.clearBurst : COLORS.clearSpark
    ctx.beginPath()
    ctx.arc(c.x + Math.cos(ang) * d, c.y + Math.sin(ang) * d, 2.5 * (1 - t) + 1, 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.restore()
}

/**
 * Hazard / crash explosion (#4): a violent flourish at the spot a run failed —
 * a brief white-hot flash, two expanding orange→red shockwave rings, and a spray
 * of red/orange/amber debris sparks flying outward and fading over
 * HAZARD_BURST_DURATION. Screen-pixel sized (a fixed flourish regardless of zoom)
 * and anchored at the world `origin` (the ball's position when it hit the hazard).
 */
function drawHazardBurst(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  origin: Vec2,
  age: number,
): void {
  const t = Math.max(0, Math.min(1, age / HAZARD_BURST_DURATION))
  const c = cam.toScreen(origin)
  ctx.save()

  // Brief white-hot flash at the very start.
  if (t < 0.18) {
    ctx.globalAlpha = (1 - t / 0.18) * 0.8
    ctx.fillStyle = '#fff7ed'
    ctx.beginPath()
    ctx.arc(c.x, c.y, 10 + t * 120, 0, Math.PI * 2)
    ctx.fill()
  }

  // Two expanding shockwave rings (orange then red), fading as they grow.
  for (let i = 0; i < 2; i++) {
    const phase = (t - i * 0.12) / (1 - i * 0.12)
    if (phase <= 0 || phase >= 1) continue
    ctx.globalAlpha = (1 - phase) * 0.8
    ctx.strokeStyle = i === 0 ? '#f97316' : '#ef4444'
    ctx.lineWidth = 4 * (1 - phase) + 1
    ctx.beginPath()
    ctx.arc(c.x, c.y, 8 + phase * 80, 0, Math.PI * 2)
    ctx.stroke()
  }

  // Radiating debris sparks, flying out (easeOut) and shrinking.
  const ease = 1 - (1 - t) * (1 - t)
  const N = 16
  for (let i = 0; i < N; i++) {
    const ang = (i / N) * Math.PI * 2 + 0.2
    const d = 6 + ease * (50 + (i % 3) * 14)
    ctx.globalAlpha = (1 - t) * 0.95
    ctx.fillStyle = i % 3 === 0 ? '#ef4444' : i % 3 === 1 ? '#f97316' : '#fbbf24'
    ctx.beginPath()
    ctx.arc(c.x + Math.cos(ang) * d, c.y + Math.sin(ang) * d, 3 * (1 - t) + 1, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

/**
 * Shattered-wall debris (#6): masonry fragments flung from the impact `origin`
 * in a cone around the ball's motion `dir`, accelerating out (easeOut), tumbling,
 * and falling under gravity while fading over WALL_SHATTER_DURATION. The broken
 * wall's dashed outline (the gap) is drawn separately by `drawWall`.
 */
function drawWallShatter(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  origin: Vec2,
  dir: Vec2,
  age: number,
): void {
  const t = Math.max(0, Math.min(1, age / WALL_SHATTER_DURATION))
  const o = cam.toScreen(origin)
  // Motion direction in screen space (world +y is up, so screen y flips).
  let dx = dir.x
  let dy = dir.y
  const dl = Math.hypot(dx, dy)
  if (dl < 1e-6) {
    dx = 1
    dy = 0
  } else {
    dx /= dl
    dy /= dl
  }
  const baseAng = Math.atan2(-dy, dx)
  const ease = 1 - (1 - t) * (1 - t)

  ctx.save()
  const N = 10
  for (let i = 0; i < N; i++) {
    const spread = (i / (N - 1) - 0.5) * 1.4 // ±0.7 rad cone around the motion
    const ang = baseAng + spread
    const dist = ease * (60 + (i % 4) * 26)
    const sx = o.x + Math.cos(ang) * dist
    const sy = o.y + Math.sin(ang) * dist + t * t * 70 // gravity pulls debris down
    const size = 6 - 3 * t
    if (size <= 0) continue
    ctx.globalAlpha = (1 - t) * 0.95
    ctx.fillStyle = i % 2 === 0 ? COLORS.brickFill : '#92400e'
    ctx.save()
    ctx.translate(sx, sy)
    ctx.rotate(ang + t * (4 + i)) // tumble
    ctx.fillRect(-size / 2, -size / 2, size, size * 0.8)
    ctx.restore()
  }
  ctx.restore()
}

/**
 * Snapped-rope dangle (#5): instead of the rope vanishing, its two severed ends
 * hang from their (live) endpoints, swinging about vertical with a quick decaying
 * oscillation and fading out over ROPE_BREAK_DURATION, plus a small amber snap
 * spark at the break midpoint early on. The whole rope is no longer drawn (it is
 * `broken`), so this is the only thing on screen for it during the animation.
 */
function drawRopeBreak(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  world: World,
  id: string,
  age: number,
): void {
  const rope = world.ropes?.find((r) => r.id === id)
  if (!rope) return
  const aw = springEndWorld(rope.a, world)
  const bw = springEndWorld(rope.b, world)
  if (!aw || !bw) return
  const t = Math.max(0, Math.min(1, age / ROPE_BREAK_DURATION))
  const stubLen = cam.px(Math.min(rope.length * 0.45, 1.4))
  // Snap hard, then settle: a damped oscillation about straight-down.
  const swing = 0.9 * Math.exp(-age / 0.5) * Math.cos(12 * age)

  ctx.save()
  ctx.globalAlpha = 1 - t
  ctx.strokeStyle = COLORS.rope
  ctx.lineWidth = 2.5
  ctx.lineCap = 'round'
  for (const end of [aw, bw]) {
    const o = cam.toScreen(end)
    const ang = Math.PI / 2 + swing // screen: straight down (+y) plus the swing
    const tip = { x: o.x + Math.cos(ang) * stubLen, y: o.y + Math.sin(ang) * stubLen }
    ctx.beginPath()
    ctx.moveTo(o.x, o.y)
    ctx.lineTo(tip.x, tip.y)
    ctx.stroke()
    ctx.fillStyle = COLORS.rope
    ctx.beginPath()
    ctx.arc(tip.x, tip.y, 2, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()

  // Snap spark at the break midpoint, only in the first slice of the animation.
  if (t < 0.4) {
    const mid = cam.toScreen({ x: (aw.x + bw.x) / 2, y: (aw.y + bw.y) / 2 })
    const st = t / 0.4
    ctx.save()
    ctx.globalAlpha = (1 - st) * 0.9
    ctx.fillStyle = '#fbbf24'
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2
      const d = 4 + st * 16
      ctx.beginPath()
      ctx.arc(mid.x + Math.cos(a) * d, mid.y + Math.sin(a) * d, 1.6, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }
}

/**
 * Timeline-scrub ghost (A-2): a highlighted echo of the ball at the scrubbed
 * recorded moment (distinct dashed indigo ring + translucent fill), plus its
 * velocity/acceleration vectors (gated by the same observation level / overlay
 * toggles as the live overlays) and a time readout. Ground frame except for the
 * subtracted reference velocity/acceleration.
 */
function drawScrubGhost(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  s: ScrubPreview,
  radius: number,
  observation: Observation,
  overlays: { velocity: boolean; acceleration: boolean; force: boolean },
  forceView: ForceView,
  refVelocity?: Vec2,
  refAcceleration?: Vec2,
  pseudo?: Vec2,
  shape?: Vec2[],
): void {
  const c = cam.toScreen(s.position)
  const r = Math.max(3, cam.px(radius))
  const poly = !!shape && shape.length >= 3

  ctx.save()
  if (poly) tracePolygonAt(ctx, cam, s.position, shape)
  else {
    ctx.beginPath()
    ctx.arc(c.x, c.y, r, 0, Math.PI * 2)
  }
  ctx.fillStyle = COLORS.scrubFill
  ctx.fill()
  ctx.strokeStyle = COLORS.scrubStroke
  ctx.lineWidth = 2
  ctx.setLineDash([4, 3])
  if (poly) tracePolygonAt(ctx, cam, s.position, shape)
  else {
    ctx.beginPath()
    ctx.arc(c.x, c.y, r + 3, 0, Math.PI * 2)
  }
  ctx.stroke()
  ctx.setLineDash([])
  ctx.restore()

  // Thickest → thinnest so overlapping arrows stay legible (matches the live scene).
  if (observation.acceleration && overlays.acceleration)
    drawAccelerationAt(ctx, cam, s.position, s.acceleration, refAcceleration)
  // Recorded free-body diagram at this moment (#4), plus the pseudo-force (#3)
  // when viewing from a non-inertial frame.
  if (observation.force && overlays.force && s.forces)
    drawFreeBodyAt(ctx, cam, s.position, s.forces, forceView, pseudo)
  if (observation.velocity && overlays.velocity)
    drawVelocityAt(ctx, cam, s.position, s.velocity, refVelocity)

  drawDragHint(ctx, cam, { world: s.position, text: `t=${s.t.toFixed(2)} s` })
}

/**
 * Measurement ruler (A-5): a teal segment with grabbable endpoint discs and a
 * pinned readout of its length (m) and angle from horizontal (°), so the player
 * can measure distances and angles directly on the scene.
 */
function drawRuler(ctx: CanvasRenderingContext2D, cam: Camera, seg: { a: Vec2; b: Vec2 }): void {
  const a = cam.toScreen(seg.a)
  const b = cam.toScreen(seg.b)
  const dist = Math.hypot(seg.b.x - seg.a.x, seg.b.y - seg.a.y)

  ctx.save()
  ctx.strokeStyle = COLORS.ruler
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(a.x, a.y)
  ctx.lineTo(b.x, b.y)
  ctx.stroke()

  for (const p of [a, b]) {
    ctx.beginPath()
    ctx.arc(p.x, p.y, 5, 0, Math.PI * 2)
    ctx.fillStyle = COLORS.rulerEnd
    ctx.fill()
    ctx.lineWidth = 2
    ctx.strokeStyle = '#fff'
    ctx.stroke()
  }
  ctx.restore()

  // Angle to the horizontal in the shared 0–90° notation (dashed baseline + arc).
  drawAngleFromHorizontal(ctx, cam, seg.a, { x: seg.b.x - seg.a.x, y: seg.b.y - seg.a.y }, COLORS.ruler)

  const mid = { x: (seg.a.x + seg.b.x) / 2, y: (seg.a.y + seg.b.y) / 2 }
  drawDragHint(ctx, cam, { world: mid, text: `${dist.toFixed(2)} m` })
}

/** World position of a spring endpoint (anchor point, or the referenced ball's
 *  centre). Null when it references a ball that isn't in the world. */
export function springEndWorld(end: SpringEnd, world: World): Vec2 | null {
  if ('anchor' in end) return end.anchor
  const b = world.balls.find((b) => b.id === end.body)
  if (!b) return null
  // Tie to a polygon vertex / edge midpoint (offset in the body frame) when set.
  return end.at ? { x: b.position.x + end.at.x, y: b.position.y + end.at.y } : b.position
}

/**
 * Spring connector: a zigzag coil between its two endpoints with short straight
 * leads, redrawn each frame so it follows the moving ball. A fixed anchor end
 * gets a small peg square. Highlighted (brighter + thicker) when selected in the
 * editor.
 */
function drawSpring(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  world: World,
  sp: Spring,
  highlight: boolean,
): void {
  const aw = springEndWorld(sp.a, world)
  const bw = springEndWorld(sp.b, world)
  if (!aw || !bw) return
  const a = cam.toScreen(aw)
  const b = cam.toScreen(bw)
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = Math.hypot(dx, dy)
  if (len < 1) return
  const ux = dx / len
  const uy = dy / len
  const nx = -uy // perpendicular (for the zigzag offset)
  const ny = ux
  const lead = Math.min(14, len * 0.25)
  const coilLen = len - lead * 2
  const coils = 8
  const segs = coils * 2
  const amp = 6

  ctx.save()
  ctx.strokeStyle = highlight ? COLORS.springHighlight : COLORS.spring
  ctx.lineWidth = highlight ? 3 : 2
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(a.x, a.y)
  ctx.lineTo(a.x + ux * lead, a.y + uy * lead)
  for (let i = 1; i < segs; i++) {
    const along = lead + (coilLen * i) / segs
    const off = amp * (i % 2 === 1 ? 1 : -1)
    ctx.lineTo(a.x + ux * along + nx * off, a.y + uy * along + ny * off)
  }
  ctx.lineTo(a.x + ux * (lead + coilLen), a.y + uy * (lead + coilLen))
  ctx.lineTo(b.x, b.y)
  ctx.stroke()

  // Peg squares at fixed anchor ends.
  ctx.fillStyle = COLORS.anchor
  const peg = 5
  if ('anchor' in sp.a) ctx.fillRect(a.x - peg, a.y - peg, peg * 2, peg * 2)
  if ('anchor' in sp.b) ctx.fillRect(b.x - peg, b.y - peg, peg * 2, peg * 2)
  ctx.restore()

  drawSpringStretch(ctx, cam, sp, aw, bw, a, b)
}

/** Shortest visible constant-force string (m, beyond the body surface) so a tiny force
 *  still shows a grabbable puller. */
export const CFORCE_LEN_BASE = 0.4
/** Constant-force string length per newton (m/N): the string length *encodes* the
 *  magnitude — like a velocity arrow's length encodes speed — so its puller tip is a
 *  true drag handle (drag it out for more force, around for a new direction).
 *
 *  Deliberately the *same* rate as the FBD force arrow (`FORCE_PX_PER_N`, which is also
 *  world-m per N once multiplied by the camera scale). The device string and that arrow
 *  share a start point and direction, so matching their per-newton growth keeps the
 *  puller exactly `CFORCE_LEN_BASE` beyond the arrowhead at *every* magnitude — the
 *  magnitude label (drawn at the puller) is therefore never overrun by the force vector.
 *  A smaller rate let the arrow outgrow the string past ~13 N and crash into the label. */
export const CFORCE_LEN_PER_N = FORCE_PX_PER_N

/**
 * World endpoints of a constant-force device's visible string: from the attached body's
 * surface (in the pull direction) out to the puller glyph. The string length encodes the
 * force magnitude (`CFORCE_LEN_BASE + mag·CFORCE_LEN_PER_N`), so the puller tip can be
 * dragged to set both magnitude (distance) and direction (angle). Shared by the renderer,
 * the canvas hit-tests, and the tip-drag so the drawn string, click target, and handle
 * all agree. Returns null only if the attached ball is missing.
 *
 * At ~zero magnitude the force vector has no direction (it is the zero vector), so we fall
 * back to +x. This is deliberate: a device dragged/edited down to 0 N must still show its
 * base-length puller so it stays visible, selectable, and draggable back to life — without
 * the fallback the handle vanishes and the device can never be edited again. The real
 * direction is preserved in the override's `angle` (independent of magnitude), so bumping
 * the magnitude back above 0 — via the slider or by dragging the tip — restores it.
 */
export function constantForceSegmentWorld(world: World, cf: ConstantForce): { start: Vec2; end: Vec2 } | null {
  const ball = world.balls.find((b) => b.id === cf.body)
  if (!ball) return null
  const mag = Math.hypot(cf.force.x, cf.force.y)
  const zero = mag < 1e-9
  const ux = zero ? 1 : cf.force.x / mag
  const uy = zero ? 0 : cf.force.y / mag
  // Grip the body *on its outline* in the pull direction — a polygon's edge, not its
  // bounding circle (which would float the string off the shape). For a circle this is
  // the perimeter point r·F̂.
  const off = bodyEdgeOffset(ball, { x: ux, y: uy })
  const start = { x: ball.position.x + off.x, y: ball.position.y + off.y }
  const lenWorld = CFORCE_LEN_BASE + mag * CFORCE_LEN_PER_N
  return { start, end: { x: start.x + ux * lenWorld, y: start.y + uy * lenWorld } }
}

/**
 * Constant-force tether ("定力装置"): a taut string from the attached body, out in the
 * force direction, ending in a small filled-diamond "puller" glyph, with the magnitude
 * labelled. The string is decoration (the true, scaled force vector is the FBD arrow); it
 * shares the force's hue so the device and its force read as one. Highlighted (brighter +
 * thicker) when selected. Display only.
 */
function drawConstantForce(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  world: World,
  cf: ConstantForce,
  highlight: boolean,
): void {
  const seg = constantForceSegmentWorld(world, cf)
  if (!seg) return
  const mag = Math.hypot(cf.force.x, cf.force.y)
  const s = cam.toScreen(seg.start)
  const e = cam.toScreen(seg.end)
  const color = highlight ? COLORS.constantForceHighlight : COLORS.constantForce

  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = highlight ? 3 : 2
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(s.x, s.y)
  ctx.lineTo(e.x, e.y)
  ctx.stroke()

  // Puller glyph: a small filled diamond at the far end (along the screen string axis).
  const sx = e.x - s.x
  const sy = e.y - s.y
  const sl = Math.hypot(sx, sy) || 1
  const dx = sx / sl
  const dy = sy / sl
  const px = -dy
  const py = dx
  const r = highlight ? 7 : 6
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(e.x + dx * r, e.y + dy * r)
  ctx.lineTo(e.x + px * r, e.y + py * r)
  ctx.lineTo(e.x - dx * r, e.y - dy * r)
  ctx.lineTo(e.x - px * r, e.y - py * r)
  ctx.closePath()
  ctx.fill()

  // Magnitude label: clear of the puller — pushed past the glyph *and* offset to the
  // side (perpendicular to the string), so it never overlaps the diamond or the string.
  ctx.font = '11px ui-sans-serif, system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(`${Math.round(mag * 10) / 10} N`, e.x + dx * (r + 6) + px * 13, e.y + dy * (r + 6) + py * 13)
  ctx.restore()
}

/** Stretch / compression are otherwise invisible (the coil just spreads or bunches
 *  with no reference). So draw an engineering-style dimension line — a double-headed
 *  arrow between thin witness lines — for the deviation from natural length, *offset to
 *  one side of the spring axis* so it never overlaps the coil or the elastic-force
 *  vector. It spans the natural-length point → the actual end (length = |s|); amber when
 *  stretched, sky when compressed. Hidden at rest (|s|≈0). Display only. */
function drawSpringStretch(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  sp: Spring,
  aw: Vec2,
  bw: Vec2,
  a: Vec2,
  b: Vec2,
): void {
  const stretch = Math.hypot(bw.x - aw.x, bw.y - aw.y) - sp.restLength // + stretched, − compressed
  if (Math.abs(stretch) < 0.03) return // at rest: nothing meaningful to dimension

  // Measure from the fixed end (anchor) when there is one, else from a. The deviation
  // segment N→E has length |s| and points outward (away from ref) when stretched — true
  // for ball↔ball springs too, since N = ref + restLength·û and E − N = s·û.
  const refIsB = 'anchor' in sp.b && !('anchor' in sp.a)
  const ref = refIsB ? b : a
  const end = refIsB ? a : b
  const dx = end.x - ref.x
  const dy = end.y - ref.y
  const L = Math.hypot(dx, dy)
  if (L < 1) return
  const ux = dx / L
  const uy = dy / L
  const nx = -uy // unit perpendicular (the offset direction)
  const ny = ux
  const restPx = cam.px(sp.restLength)
  const N = { x: ref.x + ux * restPx, y: ref.y + uy * restPx } // natural-length point
  const E = end // actual end

  // Offset the dimension line sideways off the axis.
  const OFF = 18
  const ox = nx * OFF
  const oy = ny * OFF
  const No = { x: N.x + ox, y: N.y + oy }
  const Eo = { x: E.x + ox, y: E.y + oy }
  const dimLen = Math.hypot(Eo.x - No.x, Eo.y - No.y)
  const color = stretch >= 0 ? '#f59e0b' : '#0ea5e9'
  const head = Math.min(6, dimLen / 2.5) // shrink arrowheads on short dimensions

  // Arrowhead at `tip`, pointing away from `from` (outward, toward the witness line).
  const arrow = (tip: Vec2, from: Vec2) => {
    const ddx = tip.x - from.x
    const ddy = tip.y - from.y
    const h = Math.hypot(ddx, ddy)
    if (h < 0.5) return
    const hx = ddx / h
    const hy = ddy / h
    ctx.beginPath()
    ctx.moveTo(tip.x, tip.y)
    ctx.lineTo(tip.x - hx * head - hy * head * 0.5, tip.y - hy * head + hx * head * 0.5)
    ctx.moveTo(tip.x, tip.y)
    ctx.lineTo(tip.x - hx * head + hy * head * 0.5, tip.y - hy * head - hx * head * 0.5)
    ctx.stroke()
  }

  ctx.save()
  ctx.setLineDash([])
  // Witness (extension) lines from the axis points out past the dimension line.
  ctx.strokeStyle = '#94a3b8'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(N.x, N.y)
  ctx.lineTo(No.x + nx * 4, No.y + ny * 4)
  ctx.moveTo(E.x, E.y)
  ctx.lineTo(Eo.x + nx * 4, Eo.y + ny * 4)
  ctx.stroke()
  // Dimension line with a double-headed arrow.
  ctx.strokeStyle = color
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(No.x, No.y)
  ctx.lineTo(Eo.x, Eo.y)
  ctx.stroke()
  arrow(No, Eo)
  arrow(Eo, No)
  // Signed-stretch label, a little further off the line.
  const mid = { x: (No.x + Eo.x) / 2, y: (No.y + Eo.y) / 2 }
  ctx.fillStyle = color
  ctx.font = '11px ui-sans-serif, system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(`${stretch > 0 ? '+' : ''}${stretch.toFixed(2)} m`, mid.x + nx * 11, mid.y + ny * 11)
  ctx.restore()
}

/** Ball ids a rope routes over as a *movable* pulley (`pulleys: { body }`).
 *  Those balls are drawn as ◎ to distinguish them from plain balls. */
function movablePulleyBallIds(world: World): Set<string> {
  const ids = new Set<string>()
  for (const r of world.ropes ?? []) {
    if (r.broken) continue
    for (const p of r.pulleys ?? []) if ('body' in p) ids.add(p.body)
  }
  return ids
}

/**
 * Rope connector. A direct rope is a straight line when taut, with a slight
 * catenary sag when the endpoints are closer than the rope length (slack). A *rigid*
 * rod (fixed-length joint) is instead a solid steel bar that never sags, with a pin
 * joint at each end. A rope routed over fixed pulleys is drawn as a polyline through
 * the pulley points (with a small wheel at each). A fixed anchor end gets a peg
 * square. Highlighted (brighter + thicker) when selected. A snapped rope is not drawn.
 */
function drawRope(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  world: World,
  r: Rope,
  highlight: boolean,
): void {
  if (r.broken) return
  const aw = springEndWorld(r.a, world)
  const bw = springEndWorld(r.b, world)
  if (!aw || !bw) return
  const a = cam.toScreen(aw)
  const b = cam.toScreen(bw)

  ctx.save()
  ctx.strokeStyle = highlight ? COLORS.ropeHighlight : COLORS.rope
  ctx.lineWidth = highlight ? 3.5 : 2.5
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'

  const pulleys = r.pulleys ?? []
  if (pulleys.length > 0) {
    // Resolve each pulley to a world point: a fixed point as-is, or the ball a
    // movable pulley references (the ball is the pulley). Skip if a movable pulley
    // points at a missing ball.
    const pw = (p: RopePoint): Vec2 | null =>
      'body' in p ? (world.balls.find((bb) => bb.id === p.body)?.position ?? null) : p
    const pts = pulleys.map(pw)
    if (pts.some((q) => q === null)) {
      ctx.restore()
      return
    }
    // Routed polyline a → pulleys → b (taut segments).
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    for (const q of pts) {
      const s = cam.toScreen(q as Vec2)
      ctx.lineTo(s.x, s.y)
    }
    ctx.lineTo(b.x, b.y)
    ctx.stroke()
    // A wheel at each *fixed* pulley (a movable one is the ball, already drawn).
    ctx.fillStyle = COLORS.pulley
    ctx.strokeStyle = COLORS.rope
    ctx.lineWidth = 1.5
    pulleys.forEach((p, i) => {
      if ('body' in p) return
      const s = cam.toScreen(pts[i] as Vec2)
      ctx.beginPath()
      ctx.arc(s.x, s.y, 7, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    })
  } else if (r.rigid) {
    // Rigid rod (fixed-length joint): a solid straight bar that never sags, with a
    // pin joint disc at each end. Distinct steel colour so it reads apart from a rope.
    ctx.strokeStyle = highlight ? COLORS.rodHighlight : COLORS.rod
    ctx.lineWidth = highlight ? 5 : 4
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.stroke()
    for (const pt of [a, b]) {
      ctx.beginPath()
      ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2)
      ctx.fillStyle = COLORS.rodJoint
      ctx.fill()
      ctx.lineWidth = 1.5
      ctx.strokeStyle = highlight ? COLORS.rodHighlight : COLORS.rod
      ctx.stroke()
    }
  } else {
    // Direct rope: straight when taut, slight downward sag when slack.
    const sep = Math.hypot(bw.x - aw.x, bw.y - aw.y)
    const slack = Math.max(0, r.length - sep)
    const sag = cam.px(Math.min(slack * 0.5, r.length * 0.4))
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    if (sag > 1) {
      ctx.quadraticCurveTo((a.x + b.x) / 2, (a.y + b.y) / 2 + sag * 2, b.x, b.y)
    } else {
      ctx.lineTo(b.x, b.y)
    }
    ctx.stroke()
  }

  // Peg squares at fixed anchor ends.
  ctx.fillStyle = COLORS.anchor
  const peg = 5
  if ('anchor' in r.a) ctx.fillRect(a.x - peg, a.y - peg, peg * 2, peg * 2)
  if ('anchor' in r.b) ctx.fillRect(b.x - peg, b.y - peg, peg * 2, peg * 2)
  ctx.restore()
}

/** Human label for a goal's arrival-speed window (null when unconstrained). */
function speedWindowLabel(min: number | undefined, max: number | undefined): string | null {
  if (min != null && max != null) return `速度 ${min}–${max} m/s`
  if (max != null) return `v ≤ ${max} m/s`
  if (min != null) return `v ≥ ${min} m/s`
  return null
}

/** Human label for a goal's arrival-time window (null when unconstrained). Shown
 *  alongside the speed label so a timed goal reads its requirement near the goal. */
function timeWindowLabel(min: number | undefined, max: number | undefined): string | null {
  if (min != null && max != null) return `時間 ${min}–${max} s`
  if (max != null) return `t ≤ ${max} s`
  if (min != null) return `t ≥ ${min} s`
  return null
}

/** Danger region: red fill + diagonal hatch + dashed border + label. */
function drawHazard(ctx: CanvasRenderingContext2D, cam: Camera, center: Vec2, half: Vec2): void {
  const tl = cam.toScreen({ x: center.x - half.x, y: center.y + half.y })
  const w = cam.px(half.x * 2)
  const h = cam.px(half.y * 2)
  ctx.save()
  ctx.fillStyle = COLORS.hazardFill
  ctx.fillRect(tl.x, tl.y, w, h)

  // Diagonal hatch to read clearly as "danger" even at a glance.
  ctx.beginPath()
  ctx.rect(tl.x, tl.y, w, h)
  ctx.clip()
  ctx.strokeStyle = COLORS.hazardStroke
  ctx.lineWidth = 1
  ctx.globalAlpha = 0.5
  const step = 10
  for (let x = tl.x - h; x < tl.x + w; x += step) {
    ctx.beginPath()
    ctx.moveTo(x, tl.y + h)
    ctx.lineTo(x + h, tl.y)
    ctx.stroke()
  }
  ctx.globalAlpha = 1

  ctx.restore()
  ctx.save()
  ctx.strokeStyle = COLORS.hazardStroke
  ctx.lineWidth = 2
  ctx.setLineDash([6, 4])
  ctx.strokeRect(tl.x, tl.y, w, h)
  ctx.setLineDash([])
  ctx.fillStyle = COLORS.hazardLabel
  ctx.font = '600 11px system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('危険', tl.x + w / 2, tl.y + h / 2)
  ctx.restore()
}

/**
 * Attractor: a central-force source (planet/star). A solid core with a soft
 * radial halo and a couple of dashed field rings to suggest the inverse-square
 * field reaching outward — a visual cue that the ball will be pulled toward it.
 */
function drawAttractor(ctx: CanvasRenderingContext2D, cam: Camera, a: Attractor): void {
  const c = cam.toScreen(a.position)
  // The drawn core matches the solid surface radius (the crash boundary) when set,
  // so the player can see how close is too close; a small token core otherwise.
  const core = cam.px(a.surfaceRadius ?? 0.35)
  const reach = cam.px(2.4)

  ctx.save()
  // Field halo: fades from the core outward.
  const grad = ctx.createRadialGradient(c.x, c.y, core, c.x, c.y, reach)
  grad.addColorStop(0, COLORS.attractorHalo)
  grad.addColorStop(1, 'rgba(99,102,241,0)')
  ctx.fillStyle = grad
  ctx.beginPath()
  ctx.arc(c.x, c.y, reach, 0, Math.PI * 2)
  ctx.fill()

  // Dashed field rings.
  ctx.strokeStyle = COLORS.attractorRing
  ctx.lineWidth = 1
  ctx.setLineDash([2, 4])
  for (const rm of [0.9, 1.5]) {
    ctx.beginPath()
    ctx.arc(c.x, c.y, cam.px(rm), 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.setLineDash([])

  // Solid core.
  ctx.beginPath()
  ctx.arc(c.x, c.y, core, 0, Math.PI * 2)
  ctx.fillStyle = COLORS.attractor
  ctx.fill()
  ctx.lineWidth = 2
  ctx.strokeStyle = COLORS.attractorCore
  ctx.stroke()
  ctx.restore()
}

/**
 * Point charge: a charged particle drawn as a coloured core (red for positive,
 * blue for negative) with a faint field halo and a + / − glyph, so the player can
 * read its sign at a glance — the cue for whether a like-charged ball is repelled
 * or attracted.
 */
function drawCharge(ctx: CanvasRenderingContext2D, cam: Camera, ch: Charge): void {
  const c = cam.toScreen(ch.position)
  // When the charge has a solid surface, draw the core at that radius (the crash
  // boundary) so the player can see how close is too close; a token core otherwise.
  const core = cam.px(ch.surfaceRadius ?? 0.32)
  const reach = cam.px(2.2)
  const positive = ch.q >= 0
  const main = positive ? COLORS.chargePos : COLORS.chargeNeg
  const halo = positive ? COLORS.chargeHaloPos : COLORS.chargeHaloNeg

  ctx.save()
  // Field halo fading outward.
  const grad = ctx.createRadialGradient(c.x, c.y, core, c.x, c.y, reach)
  grad.addColorStop(0, halo)
  grad.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = grad
  ctx.beginPath()
  ctx.arc(c.x, c.y, reach, 0, Math.PI * 2)
  ctx.fill()

  // Core disc.
  ctx.beginPath()
  ctx.arc(c.x, c.y, core, 0, Math.PI * 2)
  ctx.fillStyle = main
  ctx.fill()

  // + / − glyph (a horizontal bar, plus a vertical bar for positive).
  ctx.strokeStyle = COLORS.chargeGlyph
  ctx.lineWidth = Math.max(2, core * 0.28)
  ctx.lineCap = 'round'
  const arm = core * 0.5
  ctx.beginPath()
  ctx.moveTo(c.x - arm, c.y)
  ctx.lineTo(c.x + arm, c.y)
  if (positive) {
    ctx.moveTo(c.x, c.y - arm)
    ctx.lineTo(c.x, c.y + arm)
  }
  ctx.stroke()
  ctx.restore()
}

/**
 * Fluid zone: a translucent pool with a gently wavy surface line along its top
 * edge, so it reads as a body of water a ball can sink or float in. The density
 * is labelled (it sets the buoyancy / float-sink threshold).
 */
function drawFluid(ctx: CanvasRenderingContext2D, cam: Camera, z: FluidZone): void {
  const tl = cam.toScreen({ x: z.position.x - z.half.x, y: z.position.y + z.half.y })
  const w = cam.px(z.half.x * 2)
  const h = cam.px(z.half.y * 2)

  ctx.save()
  ctx.fillStyle = COLORS.fluidFill
  ctx.fillRect(tl.x, tl.y, w, h)

  // Wavy surface line across the top.
  ctx.strokeStyle = COLORS.fluidSurface
  ctx.lineWidth = 2
  ctx.beginPath()
  const waves = Math.max(2, Math.round(w / 24))
  const amp = 3
  for (let i = 0; i <= waves; i++) {
    const x = tl.x + (w * i) / waves
    const y = tl.y + (i % 2 === 0 ? 0 : amp)
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.stroke()

  ctx.fillStyle = COLORS.fluidLabel
  ctx.font = '600 11px system-ui, sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillText(`流体 ρ=${z.density}`, tl.x + 4, tl.y + 4)
  ctx.restore()
}

/**
 * Circular arc: a curved ramp / bowl / bump. Drawn as a thick stroked arc sampled
 * along its angular span, with short ticks on the *solid* side (inward for a convex
 * arc — the disc is solid; outward for a concave arc — the outside is solid) so the
 * player can read which side blocks the ball, like the hatching on solid ground.
 */
function drawArc(ctx: CanvasRenderingContext2D, cam: Camera, arc: Arc): void {
  const span = arcSpan(arc.startAngle, arc.endAngle)
  const steps = Math.max(8, Math.ceil((span / (Math.PI * 2)) * 96))
  const onArc = (a: number): Vec2 => ({
    x: arc.position.x + arc.radius * Math.cos(a),
    y: arc.position.y + arc.radius * Math.sin(a),
  })

  ctx.save()
  ctx.strokeStyle = COLORS.arc
  ctx.lineWidth = 4
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  for (let i = 0; i <= steps; i++) {
    const p = cam.toScreen(onArc(arc.startAngle + (span * i) / steps))
    if (i === 0) ctx.moveTo(p.x, p.y)
    else ctx.lineTo(p.x, p.y)
  }
  ctx.stroke()

  // Solid-side ticks. World outward radial = (cos a, sin a); screen flips y, so
  // outward in screen = (cos a, −sin a). Convex ⇒ solid toward the centre (−).
  const sign = arc.concave ? 1 : -1
  const tickLen = 7
  const ticks = Math.max(2, Math.round(steps / 3))
  ctx.lineWidth = 1.5
  for (let i = 0; i <= ticks; i++) {
    const a = arc.startAngle + (span * i) / ticks
    const p = cam.toScreen(onArc(a))
    ctx.beginPath()
    ctx.moveTo(p.x, p.y)
    ctx.lineTo(p.x + Math.cos(a) * sign * tickLen, p.y - Math.sin(a) * sign * tickLen)
    ctx.stroke()
  }
  ctx.restore()
}

/**
 * Wall: a solid slate rectangle. A *breakable* wall is drawn as masonry (brick
 * fill + mortar grid) with its break-energy threshold labelled; once shattered
 * it is shown as a faint dashed outline (the gap the ball passed through).
 */
/**
 * Slope segment. A fixed slope is a plain slate line. An adjustable slope (可変斜面)
 * draws in teal with: the angle from horizontal annotated at the pivot (always, so
 * the tilt is readable), a pinned dot on the pivot, and — when the player owns the
 * `slopeAngle` lever — a hollow grab disc on the draggable free end. The whole line
 * brightens while the slope is the panel's edit target.
 */
function drawSlope(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  s: Slope,
  selected: boolean,
  angleEditable: boolean,
): void {
  const a = cam.toScreen(s.a)
  const b = cam.toScreen(s.b)
  const adjustable = isAdjustableSlope(s)
  ctx.strokeStyle = adjustable
    ? selected
      ? COLORS.slopeAdjustableHighlight
      : COLORS.slopeAdjustable
    : COLORS.slope
  ctx.lineWidth = adjustable && selected ? 5 : 4
  ctx.beginPath()
  ctx.moveTo(a.x, a.y)
  ctx.lineTo(b.x, b.y)
  ctx.stroke()
  if (!adjustable) return

  const pivot = slopePivot(s)
  const free = slopeFree(s)
  // Angle between the horizontal and the pivot→free arm (always shown).
  drawAngleFromHorizontal(ctx, cam, pivot, sub(free, pivot), COLORS.slopePivot)

  // Pinned pivot: a small filled dot (the fixed anchor end).
  const ps = cam.toScreen(pivot)
  ctx.fillStyle = COLORS.slopePivot
  ctx.beginPath()
  ctx.arc(ps.x, ps.y, 4, 0, Math.PI * 2)
  ctx.fill()

  // Draggable free end: a hollow grab disc, only when the player can edit the angle.
  if (angleEditable) {
    const fs = cam.toScreen(free)
    ctx.fillStyle = '#ffffff'
    ctx.strokeStyle = selected ? COLORS.slopeAdjustableHighlight : COLORS.slopeAdjustable
    ctx.lineWidth = 2.5
    ctx.beginPath()
    ctx.arc(fs.x, fs.y, 6, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  }
}

function drawWall(ctx: CanvasRenderingContext2D, cam: Camera, wall: Wall): void {
  const tl = cam.toScreen({ x: wall.position.x - wall.half.x, y: wall.position.y + wall.half.y })
  const w = cam.px(wall.half.x * 2)
  const h = cam.px(wall.half.y * 2)

  if (wall.breakEnergy == null) {
    ctx.fillStyle = COLORS.wall
    ctx.fillRect(tl.x, tl.y, w, h)
    return
  }

  if (wall.broken) {
    ctx.save()
    ctx.strokeStyle = COLORS.brokenStroke
    ctx.lineWidth = 1.5
    ctx.setLineDash([3, 4])
    ctx.strokeRect(tl.x, tl.y, w, h)
    ctx.setLineDash([])
    ctx.restore()
    return
  }

  ctx.save()
  ctx.fillStyle = COLORS.brickFill
  ctx.fillRect(tl.x, tl.y, w, h)
  // Mortar grid (a couple of courses) to read as breakable masonry.
  ctx.strokeStyle = COLORS.brickMortar
  ctx.lineWidth = 1
  const rows = Math.max(1, Math.round(h / 14))
  const cols = Math.max(1, Math.round(w / 22))
  for (let r = 1; r < rows; r++) {
    const y = tl.y + (h * r) / rows
    ctx.beginPath()
    ctx.moveTo(tl.x, y)
    ctx.lineTo(tl.x + w, y)
    ctx.stroke()
  }
  for (let r = 0; r < rows; r++) {
    const offset = r % 2 === 0 ? 0 : (w / cols) / 2 // running bond
    for (let c = 0; c <= cols; c++) {
      const x = tl.x + offset + (w * c) / cols
      if (x <= tl.x || x >= tl.x + w) continue
      ctx.beginPath()
      ctx.moveTo(x, tl.y + (h * r) / rows)
      ctx.lineTo(x, tl.y + (h * (r + 1)) / rows)
      ctx.stroke()
    }
  }
  // Break-energy threshold label (the energy the player must exceed).
  ctx.fillStyle = COLORS.brickLabel
  ctx.font = '600 11px system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(`E ≥ ${wall.breakEnergy} J`, tl.x + w / 2, tl.y + h / 2)
  ctx.restore()
}

/**
 * Waypoint gate: a dashed box with a numbered badge. Violet while pending (the
 * next gate to pass drawn brighter), green with a check once passed. The player
 * must route the ball through gate 1, then 2, … before the goal counts.
 */
function drawWaypoint(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  wp: Waypoint,
  order: number,
  reached: boolean,
  isNext: boolean,
): void {
  const tl = cam.toScreen({ x: wp.position.x - wp.half.x, y: wp.position.y + wp.half.y })
  const w = cam.px(wp.half.x * 2)
  const h = cam.px(wp.half.y * 2)
  const stroke = reached
    ? COLORS.waypointDoneStroke
    : isNext
      ? COLORS.waypointNextStroke
      : COLORS.waypointStroke

  ctx.save()
  ctx.fillStyle = reached ? COLORS.waypointDoneFill : COLORS.waypointFill
  ctx.fillRect(tl.x, tl.y, w, h)
  ctx.strokeStyle = stroke
  ctx.lineWidth = isNext ? 2.5 : 1.5
  ctx.setLineDash([6, 4])
  ctx.strokeRect(tl.x, tl.y, w, h)
  ctx.setLineDash([])

  // Numbered badge in the top-left corner.
  const bx = tl.x + 11
  const by = tl.y + 11
  ctx.beginPath()
  ctx.arc(bx, by, 9, 0, Math.PI * 2)
  ctx.fillStyle = stroke
  ctx.fill()
  ctx.fillStyle = '#fff'
  ctx.font = '700 11px system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(reached ? '✓' : String(order), bx, by + 0.5)
  ctx.restore()
}

/**
 * Light-blue shaded box marking where the ball's initial position may be placed.
 * Drawn under the bodies so the ball/handle stay legible on top.
 */
function drawPlacementRange(ctx: CanvasRenderingContext2D, cam: Camera, range: Range2): void {
  const tl = cam.toScreen({ x: range.min.x, y: range.max.y })
  const br = cam.toScreen({ x: range.max.x, y: range.min.y })
  const w = br.x - tl.x
  const h = br.y - tl.y
  ctx.save()
  ctx.fillStyle = COLORS.placementFill
  ctx.fillRect(tl.x, tl.y, w, h)
  ctx.strokeStyle = COLORS.placementStroke
  ctx.lineWidth = 1.5
  ctx.setLineDash([6, 4])
  ctx.strokeRect(tl.x, tl.y, w, h)
  ctx.setLineDash([])
  ctx.fillStyle = COLORS.placementLabel
  ctx.font = '600 11px system-ui, sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillText('配置できる範囲', tl.x + 4, tl.y + 3)
  ctx.restore()
}

/**
 * The region a tethered ball may be dragged to (companion to `drawPlacementRange`):
 * a rigid rod confines its centre to a circle, a tension-only rope to the filled
 * disk inside that circle. Drawn in the same light-blue placement palette so it reads
 * as "where you can put it".
 */
function drawTetherRange(ctx: CanvasRenderingContext2D, cam: Camera, t: TetherConstraint): void {
  const c = cam.toScreen(t.origin)
  const r = cam.px(t.radius)
  ctx.save()
  ctx.beginPath()
  ctx.arc(c.x, c.y, r, 0, Math.PI * 2)
  // A rope can sit anywhere inside its reach; a rod only on the circle, so no fill.
  if (!t.rigid) {
    ctx.fillStyle = COLORS.placementFill
    ctx.fill()
  }
  ctx.strokeStyle = COLORS.placementStroke
  ctx.lineWidth = 1.5
  ctx.setLineDash([6, 4])
  ctx.stroke()
  ctx.setLineDash([])
  ctx.restore()
}

/** Dashed grab affordance around the ball, shown when initial position is editable.
 *  A polygon body is outlined by its own shape (no bounding circle); a circle ball
 *  gets a dashed ring. */
function drawPositionHandle(ctx: CanvasRenderingContext2D, cam: Camera, ball: Ball): void {
  ctx.save()
  ctx.strokeStyle = COLORS.handle
  ctx.lineWidth = 2
  ctx.setLineDash([4, 3])
  if (hasPolygon(ball)) {
    tracePolygon(ctx, cam, ball)
  } else {
    const c = cam.toScreen(ball.position)
    ctx.beginPath()
    ctx.arc(c.x, c.y, cam.px(ball.radius) + 5, 0, Math.PI * 2)
  }
  ctx.stroke()
  ctx.restore()
}

/**
 * Filled circle at the velocity arrow tip, used to drag the initial velocity.
 * When the speed is ~0 there is no real arrow, so a dashed guide is drawn from
 * the ball to the (inflated) handle to advertise that it can be pulled out.
 */
function drawVelocityHandle(ctx: CanvasRenderingContext2D, cam: Camera, ball: Ball): void {
  const handle = velocityHandleWorld(ball.position, ball.velocity)
  const actualTip = {
    x: ball.position.x + ball.velocity.x * VEL_WORLD_PER_MS,
    y: ball.position.y + ball.velocity.y * VEL_WORLD_PER_MS,
  }
  const ghost = Math.hypot(handle.x - actualTip.x, handle.y - actualTip.y) > 1e-3

  const start = cam.toScreen(ball.position)
  const tip = cam.toScreen(handle)
  ctx.save()
  if (ghost) {
    ctx.strokeStyle = COLORS.handleGuide
    ctx.lineWidth = 2
    ctx.setLineDash([5, 4])
    ctx.beginPath()
    ctx.moveTo(start.x, start.y)
    ctx.lineTo(tip.x, tip.y)
    ctx.stroke()
    ctx.setLineDash([])
  }
  ctx.beginPath()
  ctx.arc(tip.x, tip.y, 6, 0, Math.PI * 2)
  ctx.fillStyle = COLORS.handle
  ctx.fill()
  ctx.lineWidth = 2
  ctx.strokeStyle = '#fff'
  ctx.stroke()
  ctx.restore()
}

/**
 * Charge badge pinned at a ball's upper-right corner (in screen space): a small
 * coloured disc — red with a + for positive charge, blue with a − for negative —
 * drawn just *outside* the ball so it never overlaps the velocity/force vectors
 * that emanate from the centre. Lets the player read a charged ball's sign without
 * opening the inspector. Only called for balls whose charge is non-zero.
 */
function drawBallCharge(
  ctx: CanvasRenderingContext2D,
  center: Vec2,
  radius: number,
  q: number,
): void {
  const br = Math.max(7, radius * 0.55)
  // Upper-right: screen x increases right, screen y increases downward.
  const bx = center.x + radius * 0.72 + br * 0.4
  const by = center.y - radius * 0.72 - br * 0.4
  const positive = q > 0

  ctx.save()
  ctx.beginPath()
  ctx.arc(bx, by, br, 0, Math.PI * 2)
  ctx.fillStyle = positive ? COLORS.chargePos : COLORS.chargeNeg
  ctx.fill()
  ctx.lineWidth = 1.5
  ctx.strokeStyle = '#ffffff'
  ctx.stroke()

  // + / − glyph (horizontal bar always; vertical bar added for positive).
  ctx.strokeStyle = COLORS.chargeGlyph
  ctx.lineWidth = Math.max(1.6, br * 0.26)
  ctx.lineCap = 'round'
  const arm = br * 0.5
  ctx.beginPath()
  ctx.moveTo(bx - arm, by)
  ctx.lineTo(bx + arm, by)
  if (positive) {
    ctx.moveTo(bx, by - arm)
    ctx.lineTo(bx, by + arm)
  }
  ctx.stroke()
  ctx.restore()
}

/** Trim trailing zeros from a fixed-decimal number for compact readouts. */
function trimNum(n: number, digits = 2): string {
  return n.toFixed(digits).replace(/\.?0+$/, '')
}

/**
 * Pre-run setup annotation under a ball: an optional name line (ボールN, drawn in
 * the ball's trail colour to tie it to the trails/strobe/charts) above its mass
 * and the magnitude of its initial velocity, in a small translucent pill so it
 * stays legible over any background. Shown only while the run hasn't started
 * (status idle); once running the values are read from the scopes instead.
 */
/** A setup readout measured into a box, with the body anchor it belongs to.
 *  `rect` / `displaced` are filled by `pickLabelPlacement` before drawing. */
interface MeasuredLabel {
  value: string
  name?: string
  nameColor?: string
  anchor: LabelAnchor
  bw: number
  bh: number
}

const SETUP_LABEL_LINE_H = 13.5

/** Measure a setup label (name + mass + speed) into a box sized to its text,
 *  carrying the body anchor so placement can position it around the shape. */
function measureSetupLabel(
  ctx: CanvasRenderingContext2D,
  anchor: LabelAnchor,
  ball: Ball,
  name?: string,
  nameColor?: string,
): MeasuredLabel {
  const speed = Math.hypot(ball.velocity.x, ball.velocity.y)
  const value = `${trimNum(ball.mass)} kg ・ ${speed.toFixed(1)} m/s`
  // Sized 1.5× the original (font 7→10.5, padding/line-height/radius scaled to match)
  // so the name/mass/speed readout is easier to read at a glance.
  ctx.font = '600 10.5px system-ui, sans-serif'
  const padX = 4.5
  const nameW = name ? ctx.measureText(name).width : 0
  const bw = Math.max(ctx.measureText(value).width, nameW) + padX * 2
  const lines = name ? 2 : 1
  const bh = 3 + lines * SETUP_LABEL_LINE_H
  return { value, name, nameColor, anchor, bw, bh }
}

/**
 * Screen-space segments of the observation arrows a body draws (velocity /
 * acceleration / free-body forces), reconstructed from the same data + scales the
 * overlay uses, so a readout can be laid out to avoid painting over them. The
 * per-force lane offset (a few px) is ignored — immaterial for box clearance.
 * `pseudo` is the fictitious force when viewing from a non-inertial frame.
 */
function ballOverlaySegments(
  cam: Camera,
  ball: Ball,
  showVel: boolean,
  showAcc: boolean,
  showForce: boolean,
  forceView: ForceView,
  refVel: Vec2,
  refAcc: Vec2,
  pseudo?: Vec2,
): Seg[] {
  const segs: Seg[] = []
  const o = cam.toScreen(ball.position)
  // Mirror drawVector: skip negligible vectors, and flip vy for screen (+y down).
  const push = (vx: number, vy: number, scale: number, ox = o.x, oy = o.y) => {
    if (Math.hypot(vx, vy) < 1e-3) return
    segs.push({ x1: ox, y1: oy, x2: ox + vx * scale, y2: oy - vy * scale })
  }
  if (showVel) push(ball.velocity.x - refVel.x, ball.velocity.y - refVel.y, cam.scale * VEL_WORLD_PER_MS)
  if (showAcc) push(ball.acceleration.x - refAcc.x, ball.acceleration.y - refAcc.y, cam.scale * ACC_PX_PER_MSS)
  if (showForce) {
    const pxPerN = cam.scale * FORCE_PX_PER_N
    if (forceView === 'resultant') {
      let nx = pseudo?.x ?? 0
      let ny = pseudo?.y ?? 0
      for (const f of ball.appliedForces) {
        nx += f.vector.x
        ny += f.vector.y
      }
      push(nx, ny, pxPerN)
    } else {
      for (const f of ball.appliedForces) {
        const org = f.at ? cam.toScreen({ x: ball.position.x + f.at.x, y: ball.position.y + f.at.y }) : o
        push(f.vector.x, f.vector.y, pxPerN, org.x, org.y)
      }
      if (pseudo) push(pseudo.x, pseudo.y, pxPerN)
    }
  }
  return segs
}

/** Draw one (already placed) setup readout, with a leader line if it was
 *  displaced off the default spot below its body. */
function drawSetupLabel(ctx: CanvasRenderingContext2D, m: MeasuredLabel, rect: Rect, displaced: boolean): void {
  const cx = rect.x + rect.w / 2
  ctx.save()
  ctx.font = '600 10.5px system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  // Leader line back to the body when the box was moved off its default anchor,
  // so it stays clear which readout belongs to which body. It runs from the point
  // on the shape's edge nearest the box to the box centre; the box (drawn next)
  // covers the inner end. Drawn first so it sits under the box.
  if (displaced) {
    const a = m.anchor
    const rc = { x: cx, y: rect.y + rect.h / 2 }
    const dx = rc.x - a.cx
    const dy = rc.y - a.cy
    const len = Math.hypot(dx, dy) || 1
    const ux = dx / len
    const uy = dy / len
    // Approximate the shape's edge distance in the box's direction (exact for a
    // circle, where all three extents are the radius).
    const edge = Math.abs(ux) * a.side + Math.abs(uy) * (uy > 0 ? a.bottom : a.top)
    ctx.strokeStyle = m.nameColor ?? 'rgba(100,116,139,0.7)'
    ctx.lineWidth = 1
    ctx.setLineDash([3, 2])
    ctx.beginPath()
    ctx.moveTo(a.cx + ux * edge, a.cy + uy * edge)
    ctx.lineTo(rc.x, rc.y)
    ctx.stroke()
    ctx.setLineDash([])
  }
  ctx.fillStyle = 'rgba(248,250,252,0.7)'
  roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 4.5)
  ctx.fill()
  ctx.strokeStyle = 'rgba(148,163,184,0.45)'
  ctx.lineWidth = 1.5
  ctx.stroke()
  let ty = rect.y + 2.25
  if (m.name) {
    ctx.fillStyle = m.nameColor ?? 'rgba(51,65,85,0.9)'
    ctx.fillText(m.name, cx, ty)
    ty += SETUP_LABEL_LINE_H
  }
  ctx.fillStyle = 'rgba(51,65,85,0.9)'
  ctx.fillText(m.value, cx, ty)
  ctx.restore()
}

const DRAG_HINT_PAD_X = 6

/** Screen rect of the drag-hint pill. Shared by the drawer and by setup-label
 *  placement, so a readout can steer clear of the coordinate panel a dragged ball
 *  carries. */
function dragHintRect(ctx: CanvasRenderingContext2D, cam: Camera, hint: { world: Vec2; text: string }): Rect {
  const p = cam.toScreen(hint.world)
  ctx.save()
  ctx.font = '600 12px system-ui, sans-serif'
  const w = ctx.measureText(hint.text).width + DRAG_HINT_PAD_X * 2
  ctx.restore()
  return { x: p.x + 12, y: p.y - 22, w, h: 20 }
}

/** A small pinned readout (coordinates / velocity) shown next to a drag point. */
function drawDragHint(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  hint: { world: Vec2; text: string },
): void {
  const { x: bx, y: by, w: bw, h: bh } = dragHintRect(ctx, cam, hint)
  ctx.save()
  ctx.font = '600 12px system-ui, sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = COLORS.hintBg
  roundRect(ctx, bx, by, bw, bh, 4)
  ctx.fill()
  ctx.fillStyle = COLORS.hintText
  ctx.fillText(hint.text, bx + DRAG_HINT_PAD_X, by + bh / 2)
  ctx.restore()
}

function roundRect(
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

function drawPolyline(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  pts: Vec2[],
  color: string,
  width: number,
  dash: number[] | null,
): void {
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.lineJoin = 'round'
  ctx.setLineDash(dash ?? [])
  ctx.beginPath()
  const p0 = cam.toScreen(pts[0])
  ctx.moveTo(p0.x, p0.y)
  for (let i = 1; i < pts.length; i++) {
    const p = cam.toScreen(pts[i])
    ctx.lineTo(p.x, p.y)
  }
  ctx.stroke()
  ctx.restore()
}

/** Samples per strobe ghost. The path is one point per fixed step (1/60 s), so
 *  a stride of 9 ≈ a flash every 0.15 s — even time spacing whatever the speed. */
const STROBE_STRIDE = 9

/**
 * Strobe overlay (A-3): faint ball-sized echoes dropped at equal time intervals
 * along the trajectory. Because the path is sampled once per fixed step, equal
 * index spacing is equal *time* spacing — so ghosts spreading apart read as
 * speeding up and bunching together as slowing down.
 */
function drawStrobe(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  path: Vec2[],
  radius: number,
  fill: string = COLORS.strobe,
  stroke: string = COLORS.strobeStroke,
  shape?: Vec2[],
): void {
  const r = Math.max(2, cam.px(radius))
  const poly = !!shape && shape.length >= 3
  ctx.save()
  ctx.fillStyle = fill
  ctx.strokeStyle = stroke
  ctx.lineWidth = 1
  for (let i = STROBE_STRIDE; i < path.length; i += STROBE_STRIDE) {
    if (poly) {
      tracePolygonAt(ctx, cam, path[i], shape)
    } else {
      const p = cam.toScreen(path[i])
      ctx.beginPath()
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
    }
    ctx.fill()
    ctx.stroke()
  }
  ctx.restore()
}

/** One faint field arrow centred at screen (x,y), pointing along the screen-space
 *  unit (ux,uy), extending `len` each way with an `hs`-sized arrowhead. Stroke /
 *  fill style is set by the caller. Shared by the global overlay and field zones. */
function strokeFieldArrow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  ux: number,
  uy: number,
  len: number,
  hs: number,
): void {
  const x2 = x + ux * len
  const y2 = y + uy * len
  ctx.beginPath()
  ctx.moveTo(x - ux * len, y - uy * len)
  ctx.lineTo(x2, y2)
  ctx.stroke()
  const a = Math.atan2(y2 - y, x2 - x)
  ctx.beginPath()
  ctx.moveTo(x2, y2)
  ctx.lineTo(x2 - hs * Math.cos(a - Math.PI / 6), y2 - hs * Math.sin(a - Math.PI / 6))
  ctx.lineTo(x2 - hs * Math.cos(a + Math.PI / 6), y2 - hs * Math.sin(a + Math.PI / 6))
  ctx.closePath()
  ctx.fill()
}

/** One B-field symbol at screen (x,y), radius r: ⊙ (a dot, out of the page) when
 *  `out`, else ⊗ (a cross, into the page). Stroke / fill style set by the caller. */
function strokeBSymbol(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  out: boolean,
): void {
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.stroke()
  if (out) {
    ctx.beginPath()
    ctx.arc(x, y, r * 0.28, 0, Math.PI * 2)
    ctx.fill()
  } else {
    const d = r * 0.6
    ctx.beginPath()
    ctx.moveTo(x - d, y - d)
    ctx.lineTo(x + d, y + d)
    ctx.moveTo(x + d, y - d)
    ctx.lineTo(x - d, y + d)
    ctx.stroke()
  }
}

/**
 * Uniform-field overlay: a faint background tiling that makes the global electric
 * and magnetic fields visible. The electric field is drawn as small arrows all
 * pointing along E (it fills space uniformly); the magnetic field (perpendicular
 * to the plane) as ⊙ (out of the screen, B_z > 0) or ⊗ (into the screen, B_z < 0)
 * symbols. Screen-space tiled (the field is the same everywhere). No-op when
 * neither field is set, so other stages are unchanged.
 */
function drawUniformFields(ctx: CanvasRenderingContext2D, world: World, w: number, h: number): void {
  const E = world.params.electricField
  const Bz = world.params.magneticField ?? 0
  const spacing = 64

  if (E && (E.x !== 0 || E.y !== 0)) {
    const mag = Math.hypot(E.x, E.y)
    const ux = E.x / mag
    const uy = -E.y / mag // screen y is flipped
    ctx.save()
    ctx.strokeStyle = COLORS.eFieldArrow
    ctx.fillStyle = COLORS.eFieldArrow
    ctx.lineWidth = 1.5
    for (let y = spacing / 2; y < h; y += spacing)
      for (let x = spacing / 2; x < w; x += spacing) strokeFieldArrow(ctx, x, y, ux, uy, 15, 5)
    ctx.restore()
  }

  if (Bz !== 0) {
    const out = Bz > 0 // out of the page ⇒ a dot; into the page ⇒ a cross
    // Offset half a cell from the E grid so the two don't collide when combined.
    ctx.save()
    ctx.strokeStyle = COLORS.bFieldSymbol
    ctx.fillStyle = COLORS.bFieldSymbol
    ctx.lineWidth = 1.5
    for (let y = spacing; y < h; y += spacing)
      for (let x = spacing; x < w; x += spacing) strokeBSymbol(ctx, x, y, 6, out)
    ctx.restore()
  }
}

/**
 * Field-zone overlay: a tinted rectangle with a dashed border and label, plus the
 * E arrows / B ⊙⊗ symbols clipped *inside* it and modulated by the zone's
 * oscillation multiplier at the current time. As m(t) swings, the E arrows
 * stretch / shrink and flip direction and the B symbol swaps ⊙↔⊗ — so an
 * oscillating gap field visibly pulses and reverses (the cyclotron's accelerating
 * gap). Tiled in screen space within the zone's screen rectangle.
 */
function drawFieldZone(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  z: FieldZone,
  time: number,
  selected = false,
): void {
  const tl = cam.toScreen({ x: z.position.x - z.half.x, y: z.position.y + z.half.y })
  const br = cam.toScreen({ x: z.position.x + z.half.x, y: z.position.y - z.half.y })
  const x0 = Math.min(tl.x, br.x)
  const y0 = Math.min(tl.y, br.y)
  const w = Math.abs(br.x - tl.x)
  const h = Math.abs(br.y - tl.y)
  const m = oscillationMultiplier(z.oscillation, time)

  ctx.save()
  ctx.fillStyle = COLORS.fieldZoneFill
  ctx.fillRect(x0, y0, w, h)
  ctx.strokeStyle = COLORS.fieldZoneBorder
  // A selected zone (the fieldZone lever target) gets a bolder solid border.
  ctx.lineWidth = selected ? 3 : 1.5
  ctx.setLineDash(selected ? [] : [6, 4])
  ctx.strokeRect(x0, y0, w, h)
  ctx.setLineDash([])

  // Clip the field glyphs to the rectangle.
  ctx.beginPath()
  ctx.rect(x0, y0, w, h)
  ctx.clip()
  const spacing = 46

  const E = z.electricField
  if (E && (E.x !== 0 || E.y !== 0) && m !== 0) {
    const sign = m >= 0 ? 1 : -1
    const mag = Math.hypot(E.x, E.y)
    const ux = (sign * E.x) / mag
    const uy = (-sign * E.y) / mag // screen y is flipped
    const len = 6 + 9 * Math.min(1, Math.abs(m)) // pulse length with |m|
    ctx.strokeStyle = COLORS.eFieldArrow
    ctx.fillStyle = COLORS.eFieldArrow
    ctx.lineWidth = 1.5
    for (let y = y0 + spacing / 2; y < y0 + h; y += spacing)
      for (let x = x0 + spacing / 2; x < x0 + w; x += spacing)
        strokeFieldArrow(ctx, x, y, ux, uy, len, 5)
  }

  const Bz = z.magneticField
  if (Bz != null && Bz !== 0 && m !== 0) {
    const out = Bz * m > 0
    ctx.strokeStyle = COLORS.bFieldSymbol
    ctx.fillStyle = COLORS.bFieldSymbol
    ctx.lineWidth = 1.5
    for (let y = y0 + spacing; y < y0 + h; y += spacing)
      for (let x = x0 + spacing; x < x0 + w; x += spacing) strokeBSymbol(ctx, x, y, 6, out)
  }
  ctx.restore()

  // Label (outside the clip).
  ctx.save()
  ctx.fillStyle = COLORS.fieldZoneLabel
  ctx.font = '600 11px system-ui, sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillText(z.oscillation ? '場（振動）' : '場', x0 + 4, y0 + 4)
  ctx.restore()
}

function drawGrid(
  ctx: CanvasRenderingContext2D,
  frame: CameraFrame,
  cam: ReturnType<typeof makeCamera>,
  w: number,
  h: number,
): void {
  ctx.strokeStyle = COLORS.grid
  ctx.lineWidth = 1
  const left = frame.center.x - frame.metersWide / 2
  const right = frame.center.x + frame.metersWide / 2
  const metersTall = frame.metersWide * (h / w)
  const bottom = frame.center.y - metersTall / 2
  const top = frame.center.y + metersTall / 2

  for (let x = Math.ceil(left); x <= right; x++) {
    if (x === 0) continue // origin axis drawn separately
    const p = cam.toScreen({ x, y: 0 })
    ctx.beginPath()
    ctx.moveTo(p.x, 0)
    ctx.lineTo(p.x, h)
    ctx.stroke()
  }
  for (let y = Math.ceil(bottom); y <= top; y++) {
    if (y === 0) continue // origin axis drawn separately
    const p = cam.toScreen({ x: 0, y })
    ctx.beginPath()
    ctx.moveTo(0, p.y)
    ctx.lineTo(w, p.y)
    ctx.stroke()
  }

  // Origin axes (x=0 and y=0), emphasized so the position readout has a frame.
  const origin = cam.toScreen({ x: 0, y: 0 })
  ctx.strokeStyle = COLORS.axis
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(origin.x, 0)
  ctx.lineTo(origin.x, h)
  ctx.moveTo(0, origin.y)
  ctx.lineTo(w, origin.y)
  ctx.stroke()

  drawAxisTicks(ctx, cam, origin, { left, right, bottom, top })
}

/**
 * Tick marks every 5 m along the origin axes (the `----+----+----` look) with the
 * coordinate labelled beside each, so positions are readable without the ruler.
 * Skips 0 (the origin already has its own marker).
 */
const TICK_STEP = 5
function drawAxisTicks(
  ctx: CanvasRenderingContext2D,
  cam: ReturnType<typeof makeCamera>,
  origin: Vec2,
  bounds: { left: number; right: number; bottom: number; top: number },
): void {
  const tick = 5 // half-length of each tick mark (px)
  ctx.save()
  ctx.font = '11px system-ui, sans-serif'
  ctx.lineWidth = 1.5
  ctx.strokeStyle = COLORS.axis

  // x-axis ticks (along y=0).
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  for (let x = Math.ceil(bounds.left / TICK_STEP) * TICK_STEP; x <= bounds.right; x += TICK_STEP) {
    if (x === 0) continue
    const p = cam.toScreen({ x, y: 0 })
    ctx.strokeStyle = COLORS.axis
    ctx.beginPath()
    ctx.moveTo(p.x, origin.y - tick)
    ctx.lineTo(p.x, origin.y + tick)
    ctx.stroke()
    ctx.lineWidth = 3
    ctx.strokeStyle = COLORS.bg
    ctx.strokeText(`${x}`, p.x, origin.y + tick + 2)
    ctx.fillStyle = COLORS.axisLabel
    ctx.fillText(`${x}`, p.x, origin.y + tick + 2)
    ctx.lineWidth = 1.5
  }

  // y-axis ticks (along x=0).
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  for (let y = Math.ceil(bounds.bottom / TICK_STEP) * TICK_STEP; y <= bounds.top; y += TICK_STEP) {
    if (y === 0) continue
    const p = cam.toScreen({ x: 0, y })
    ctx.strokeStyle = COLORS.axis
    ctx.beginPath()
    ctx.moveTo(origin.x - tick, p.y)
    ctx.lineTo(origin.x + tick, p.y)
    ctx.stroke()
    ctx.lineWidth = 3
    ctx.strokeStyle = COLORS.bg
    ctx.strokeText(`${y}`, origin.x + tick + 3, p.y)
    ctx.fillStyle = COLORS.axisLabel
    ctx.fillText(`${y}`, origin.x + tick + 3, p.y)
    ctx.lineWidth = 1.5
  }
  ctx.restore()
}

/**
 * Origin marker + label, drawn after the static bodies so it stays visible even
 * when the origin sits on a surface (e.g. Stage 1's floor top at y=0).
 */
function drawOrigin(ctx: CanvasRenderingContext2D, cam: ReturnType<typeof makeCamera>): void {
  const origin = cam.toScreen({ x: 0, y: 0 })
  ctx.fillStyle = COLORS.origin
  ctx.beginPath()
  ctx.arc(origin.x, origin.y, 3.5, 0, Math.PI * 2)
  ctx.fill()

  ctx.font = '12px system-ui, sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'bottom' // sit above the origin so a floor at y=0 doesn't hide it
  ctx.lineWidth = 3
  ctx.strokeStyle = COLORS.bg // halo for legibility over any background
  ctx.strokeText('原点 (0, 0)', origin.x + 7, origin.y - 5)
  ctx.fillText('原点 (0, 0)', origin.x + 7, origin.y - 5)
}
