import type { WorldParams } from '@/engine'

/**
 * One ball's end-of-run outcome within a trial. The keys mirror the per-ball
 * fields of `TrialLog`, so the results chart can plot a selected ball by spreading
 * `{ ...trial, ...trial.balls[i] }` before reading a metric (#2). The top-level
 * `TrialLog` fields hold the focused ball (balls[0]) for back-compat.
 */
export interface TrialBallOutcome {
  posX: number
  posY: number
  dispX: number
  dispY: number
  maxSpeed: number
  initX: number
  initY: number
  initVx: number
  initVy: number
  /** Velocity x-component at the end of the run, m/s. For a cleared run this is the
   *  speed at the goal (ゴール時の速度), since the run ends on arrival. */
  endVx: number
  /** Velocity y-component at the end of the run, m/s. */
  endVy: number
  mass: number
  charge?: number
}

/**
 * One recorded experiment (requirement §10). Created when a run ends — either by
 * clearing the goal (success) or by reset/re-run (fail) — capturing the ball's
 * end-of-run state so the results graph can plot any of these against the params.
 */
export interface TrialLog {
  id: number
  stageId: number
  /** Editable parameters used for this run (the "edit content"). */
  params: WorldParams
  success: boolean
  /** Final x coordinate at the end of the run, m (座標x). */
  posX: number
  /** Final y coordinate, m (座標y). */
  posY: number
  /** Displacement in x from start to end, m (変位x). */
  dispX: number
  /** Displacement in y from start to end, m (変位y). */
  dispY: number
  /** Peak speed during the run, m/s. */
  maxSpeed: number
  /** Initial x coordinate at run start, m (the edited 初期位置x). */
  initX: number
  /** Initial y coordinate at run start, m (the edited 初期位置y). */
  initY: number
  /** Initial velocity x-component at run start, m/s (the edited 初速度). */
  initVx: number
  /** Initial velocity y-component at run start, m/s. */
  initVy: number
  /** Velocity x-component at the end of the run, m/s — the speed at the goal for a
   *  cleared run (ゴール時の速度). Optional so lightweight TrialLog builders (tests,
   *  the solver) may omit it; range-condition readers fall back to 0. */
  endVx?: number
  /** Velocity y-component at the end of the run, m/s. */
  endVy?: number
  /** Mass of the watched ball for this run, kg (the edited 質量). */
  mass: number
  /** Electric charge of the watched ball for this run (the edited 電荷). Absent on uncharged stages. */
  charge?: number
  /** Spring constant k of the stage's first spring for this run, N/m (the edited バネ定数). Absent on spring-free stages. */
  springK?: number
  /** Natural length L of the stage's first rope for this run, m (the edited 糸の長さ). Absent on rope-free stages. */
  ropeLength?: number
  /** Angle of the stage's first angle-adjustable slope for this run, degrees (the
   *  edited 斜面角度). Absent on stages without an adjustable slope. */
  slopeAngle?: number
  /** Per-ball end-of-run outcomes (index parallel to world.balls). balls[0] equals
   *  the top-level fields above. Lets the results graph plot any ball (#2). Set by
   *  the store on every real run; optional so lightweight TrialLog builders (tests,
   *  the solver's extra-goal check) can omit it and the chart falls back to balls[0]. */
  balls?: TrialBallOutcome[]
  /** Simulated duration, s. */
  duration: number
  /** True if the run ended by touching a hazard (a terminal failure). */
  hitHazard: boolean
  /**
   * True if an editable parameter was changed while this run was in progress.
   * Such a trial doesn't reflect a single fixed condition, so it is excluded
   * from the accumulated results graph.
   */
  dirty: boolean
}
