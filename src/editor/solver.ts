import { step, type Vec2, type World, type WorldParams } from '@/engine'
import {
  defineStage,
  type ExtraGoalCondition,
  type Range2,
  type StageData,
  type StageDef,
} from '@/stages'
import type { TrialLog } from '@/state/log'

/**
 * Solvability sweep (editor Phase 3). Sweeps a coarse grid over the stage's
 * *editable* dimensions (gravity / friction / initial position / initial
 * velocity) and, for every combination, runs the real engine to produce a
 * `TrialLog` — the same data the game records on a clear. From one sweep it
 * reports whether the main goal AND each extra goal are reachable, with a
 * concrete example.
 *
 * It is a heuristic, not a proof: a ✓ means a real clearing run was found, a ✗
 * means none was found *in this coarse sampling* (a narrow solution may be
 * missed). To make the common bonus goals reliable, the sweep is
 * threshold-aware — the numeric values written in extra-goal conditions are
 * injected as sample points (a speed threshold becomes velocities at that speed
 * in several directions; a gravity/friction threshold becomes that value).
 */

export interface SolveExample {
  params: WorldParams
  position?: Vec2
  velocity?: Vec2
  mass?: number
  restitution?: number
  charge?: number
  springK?: number
}

/** All per-axis electric-field vectors explored when the field is editable. */
function efieldVecs(): Vec2[] {
  const out: Vec2[] = []
  for (const x of EFIELD_AXIS_GRID) for (const y of EFIELD_AXIS_GRID) out.push({ x, y })
  return out
}

export interface SolveTarget {
  id: string
  label: string
  solved: boolean
  /** How many sampled combinations satisfied this target (robustness hint, §8). */
  count: number
  example?: SolveExample
}

export interface SolveReport {
  combos: number
  /** True if the grid was shrunk to stay within the budget (coarser search). */
  truncated: boolean
  targets: SolveTarget[]
}

const GRAVITY_GRID = [0, 0.4, 0.8, 1.2, 1.6, 2.0]
const FRICTION_GRID = [0, 0.1, 0.2, 0.3, 0.5, 0.7, 1.0]
const DRAG_GRID = [0, 0.5, 1, 2, 3, 4]
const MASS_GRID = [0.5, 1, 2]
const RESTITUTION_GRID = [0, 0.3, 0.6, 0.9]
const CHARGE_GRID = [-5, -3, -1, 1, 2, 3, 4, 5]
const SPRING_K_GRID = [1, 2, 4, 6, 8, 12, 16, 20]
// Uniform electric field: a cross-product of per-axis values (so direction and
// magnitude are both explored). Magnetic field: a scalar sweep over both signs.
const EFIELD_AXIS_GRID = [-10, -5, -2, 0, 2, 5, 10]
const BFIELD_GRID = [-3, -2, -1.5, -1, -0.8, -0.5, 0.5, 0.8, 1, 1.2, 1.5, 2, 3]
const COMBO_CAP = 3500
const MAX_STEPS = 600
// Initial velocity is bounded by a player-owned cap (base ±8 m/s), so the sweep
// explores that base box rather than a per-stage range.
const SOLVER_VELOCITY_RANGE: Range2 = { min: { x: -8, y: -8 }, max: { x: 8, y: 8 } }

interface Thresholds {
  gravity: number[]
  friction: number[]
  speed: number[]
}

/** Pull the numeric thresholds out of the extra-goal conditions. */
function collectThresholds(cond: ExtraGoalCondition, acc: Thresholds): void {
  switch (cond.kind) {
    case 'and':
      cond.of.forEach((c) => collectThresholds(c, acc))
      break
    case 'gravityAtMost':
    case 'gravityAtLeast':
      acc.gravity.push(cond.value)
      break
    case 'frictionAtMost':
    case 'frictionAtLeast':
      acc.friction.push(cond.value)
      break
    case 'initSpeedAtMost':
    case 'initSpeedAtLeast':
      acc.speed.push(cond.value)
      break
    // durationAtMost depends on the dynamics — can't be targeted directly.
  }
}

const uniq = (xs: number[]) => [...new Set(xs.map((x) => Math.round(x * 1000) / 1000))]

function linspace(min: number, max: number, n: number): number[] {
  if (n <= 1) return [(min + max) / 2]
  const out: number[] = []
  for (let i = 0; i < n; i++) out.push(min + (max - min) * (i / (n - 1)))
  return out
}

function gridVecs(range: Range2, n: number): Vec2[] {
  const xs = linspace(range.min.x, range.max.x, n)
  const ys = linspace(range.min.y, range.max.y, n)
  const out: Vec2[] = []
  for (const x of xs) for (const y of ys) out.push({ x, y })
  return out
}

const clampVec = (v: Vec2, range: Range2): Vec2 => ({
  x: Math.max(range.min.x, Math.min(range.max.x, v.x)),
  y: Math.max(range.min.y, Math.min(range.max.y, v.y)),
})

/** `count` velocities of magnitude `speed`, evenly spread in direction. */
function polar(speed: number, count: number): Vec2[] {
  const out: Vec2[] = []
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2
    out.push({ x: speed * Math.cos(a), y: speed * Math.sin(a) })
  }
  return out
}

function simulateTrial(
  stageDef: StageDef,
  stageId: number,
  params: WorldParams,
  position: Vec2,
  velocity: Vec2,
  mass: number,
  restitution: number,
  springK?: number,
  charge?: number,
): TrialLog {
  const { balls, statics, springs } = stageDef.build()
  const ball = balls[0]
  const startX = ball.position.x
  const startY = ball.position.y
  ball.position = { ...position }
  ball.velocity = { ...velocity }
  ball.mass = mass
  ball.restitution = restitution
  if (charge !== undefined) ball.charge = charge
  const initVx = ball.velocity.x
  const initVy = ball.velocity.y
  if (springs && springK !== undefined) for (const sp of springs) sp.k = springK

  const world: World = {
    params,
    balls,
    statics,
    ...(springs ? { springs } : {}),
    reachedGoal: false,
    failed: false,
    time: 0,
  }
  let maxSpeed = 0
  let success = false
  for (let i = 0; i < MAX_STEPS; i++) {
    step(world)
    const sp = Math.hypot(ball.velocity.x, ball.velocity.y)
    if (sp > maxSpeed) maxSpeed = sp
    if (world.failed) break // hazard touch — terminal failure, never a clear
    if (world.reachedGoal) {
      success = true
      break
    }
  }
  return {
    id: 0,
    stageId,
    params,
    success,
    posX: ball.position.x,
    posY: ball.position.y,
    dispX: ball.position.x - startX,
    dispY: ball.position.y - startY,
    maxSpeed,
    initX: startX,
    initY: startY,
    initVx,
    initVy,
    mass,
    ...(charge !== undefined ? { charge } : {}),
    ...(springs && springs.length > 0 ? { springK: springs[0].k } : {}),
    duration: world.time,
    hitHazard: world.failReason === 'hazard',
    dirty: false,
  }
}

export function sweepSolvability(data: StageData): SolveReport {
  const stageDef = defineStage(data)
  const sample = stageDef.build().balls[0]
  const defPos: Vec2 = { ...sample.position }
  const defVel: Vec2 = { ...sample.velocity }
  const defMass = sample.mass
  const defRest = sample.restitution

  const thresholds: Thresholds = { gravity: [], friction: [], speed: [] }
  for (const g of data.extraGoals ?? []) collectThresholds(g.condition, thresholds)

  // A lever is sweepable unless the stage locks it (a fully-progressed player has
  // unlocked them all, so the stage lock is the only gate the solver respects).
  const locked = new Set(data.lockedEditable ?? [])

  // Scalar axes: grid + condition thresholds when editable, else the default.
  const gravity = !locked.has('gravity')
    ? uniq([...GRAVITY_GRID, ...thresholds.gravity.filter((v) => v >= 0)]).map((g) => ({
        gravityG: g,
        gravityEnabled: true,
      }))
    : [{ gravityG: data.initialParams.gravityG, gravityEnabled: data.initialParams.gravityEnabled }]
  const friction = !locked.has('friction')
    ? uniq([...FRICTION_GRID, ...thresholds.friction.filter((v) => v >= 0)])
    : [data.initialParams.friction]
  // Drag is only swept when the stage opts in (defines initialParams.drag) and
  // does not lock it; otherwise it stays at the stage default (undefined ≈ 0), so
  // stages that don't use drag are unaffected — same combos, same physics.
  const hasDrag = data.initialParams.drag !== undefined
  const dragActive = hasDrag && !locked.has('drag')
  const drag = dragActive ? uniq(DRAG_GRID) : [data.initialParams.drag ?? 0]

  const posActive = !locked.has('initialPosition') && !!data.positionRange
  const velActive = !locked.has('initialVelocity')
  const posRange = data.positionRange as Range2
  const velRange = SOLVER_VELOCITY_RANGE

  // Per-body levers (mass / restitution). Sweepable unless locked; both grids
  // always include the stage default so existing solutions are kept. When the
  // search is over budget these collapse first (they're usually not the crux),
  // so stages that don't focus on them stay as fast/accurate as before.
  const massActive = !locked.has('mass')
  const restActive = !locked.has('restitution')

  // Spring stiffness k. Swept only when the stage has springs and does not lock
  // springK; otherwise the spring keeps its authored k (spring-free stages add
  // no extra dimension — undefined means "leave the spring as built").
  const hasSprings = (data.springs?.length ?? 0) > 0
  const springActive = hasSprings && !locked.has('springK')
  const springKs: (number | undefined)[] = springActive ? uniq(SPRING_K_GRID) : [undefined]

  // Charge q (per-ball). Swept only when the stage has a charge source and does
  // not lock it; otherwise the ball keeps its built charge (uncharged stages add
  // no dimension — undefined means "leave the ball as built").
  const hasCharge = data.statics.some((s) => s.type === 'charge')
  const chargeActive = hasCharge && !locked.has('charge')
  const charges: (number | undefined)[] = chargeActive ? uniq(CHARGE_GRID) : [undefined]

  // Uniform fields (electric / magnetic). Swept only when the stage defines the
  // field in initialParams and does not lock it; otherwise the authored value is
  // kept (undefined means "no field" — stages without fields add no dimension and
  // are completely unaffected).
  const hasEField = data.initialParams.electricField !== undefined
  const eFieldActive = hasEField && !locked.has('electricField')
  const eFields: (Vec2 | undefined)[] = eFieldActive
    ? [data.initialParams.electricField!, ...efieldVecs()]
    : [data.initialParams.electricField]
  const hasBField = data.initialParams.magneticField !== undefined
  const bFieldActive = hasBField && !locked.has('magneticField')
  const bFields: (number | undefined)[] = bFieldActive
    ? uniq([data.initialParams.magneticField!, ...BFIELD_GRID])
    : [data.initialParams.magneticField]

  // Always include the stage default so "edit only some levers" solutions are
  // found; threshold speeds are injected as polar velocities so speed-based
  // bonus goals (the common kind) are reliably hit.
  const buildPositions = (n: number): Vec2[] =>
    posActive ? [defPos, ...gridVecs(posRange, n)] : [defPos]
  const buildVelocities = (n: number): Vec2[] => {
    if (!velActive) return [defVel]
    const out = [defVel, ...gridVecs(velRange, n)]
    for (const s of uniq(thresholds.speed.filter((v) => v > 0))) out.push(...polar(s, 8))
    return out.map((v) => clampVec(v, velRange))
  }

  let posN = posActive ? 3 : 1
  let velN = velActive ? 4 : 1
  let massOn = massActive
  let restOn = restActive
  const massesOf = () => (massOn ? uniq([defMass, ...MASS_GRID]) : [defMass])
  const restsOf = () => (restOn ? uniq([defRest, ...RESTITUTION_GRID]) : [defRest])
  let positions = buildPositions(posN)
  let velocities = buildVelocities(velN)
  let truncated = false
  const combosOf = () =>
    gravity.length *
    friction.length *
    drag.length *
    massesOf().length *
    restsOf().length *
    springKs.length *
    charges.length *
    eFields.length *
    bFields.length *
    positions.length *
    velocities.length
  while (combosOf() > COMBO_CAP) {
    if (massOn) {
      massOn = false
    } else if (restOn) {
      restOn = false
    } else if (velN > 2) {
      velN--
      velocities = buildVelocities(velN)
    } else if (posN > 2) {
      posN--
      positions = buildPositions(posN)
    } else break
    truncated = true
  }

  const extras = stageDef.extraGoals ?? []
  const targets: SolveTarget[] = [
    { id: 'main', label: 'メインゴール', solved: false, count: 0 },
    ...extras.map((g) => ({ id: g.id, label: g.label, solved: false, count: 0 })),
  ]

  const masses = massesOf()
  const rests = restsOf()
  let combos = 0
  for (const g of gravity) {
    for (const fr of friction) {
      for (const b of drag) {
        for (const m of masses) {
          for (const re of rests) {
            for (const sk of springKs) {
            for (const ch of charges) {
            for (const ef of eFields) {
            for (const bf of bFields) {
            for (const pos of positions) {
              for (const vel of velocities) {
                combos++
                const params: WorldParams = {
                  gravityG: g.gravityG,
                  gravityEnabled: g.gravityEnabled,
                  friction: fr,
                  ...(hasDrag ? { drag: b } : {}),
                  ...(ef !== undefined ? { electricField: ef } : {}),
                  ...(bf !== undefined ? { magneticField: bf } : {}),
                }
                const trial = simulateTrial(stageDef, data.id, params, pos, vel, m, re, sk, ch)
                const example: SolveExample = {
                  params,
                  ...(posActive ? { position: pos } : {}),
                  ...(velActive ? { velocity: vel } : {}),
                  ...(massActive ? { mass: m } : {}),
                  ...(restActive ? { restitution: re } : {}),
                  ...(chargeActive && ch !== undefined ? { charge: ch } : {}),
                  ...(springActive && sk !== undefined ? { springK: sk } : {}),
                }
                if (trial.success) {
                  const main = targets[0]
                  main.count++
                  if (!main.solved) {
                    main.solved = true
                    main.example = example
                  }
                }
                extras.forEach((goal, i) => {
                  if (goal.test(trial)) {
                    const t = targets[i + 1]
                    t.count++
                    if (!t.solved) {
                      t.solved = true
                      t.example = example
                    }
                  }
                })
              }
            }
            }
            }
            }
            }
          }
        }
      }
    }
  }

  return { combos, truncated, targets }
}
