import type { WorldParams } from '@/engine'
import type { TrialLog } from './log'
import {
  REALTIME_METRICS,
  RESULT_INPUT_GROUP,
  RESULT_METRICS,
  type Metric,
  type Sample,
} from './metrics'

/**
 * A manually-recorded instantaneous reading. Where a `TrialLog` is one row per
 * finished run (recorded automatically on clear / reset), a snapshot is one row
 * per *chosen instant*: the player pauses, scrubs the timeline to a moment (e.g.
 * the ball passing a position, or a target time), and presses 記録. This lets them
 * log "the state when passing here" or "the state at this time", as in a real
 * experiment. Stored on a separate track from the trials; the results chart picks
 * the dataset to plot via a pulldown.
 */
export interface Snapshot {
  id: number
  stageId: number
  /** Which ball this reading is for (the chart's selected ball at capture time). */
  ballIndex: number
  /** The captured per-step reading (position/velocity/acceleration/energy/…). */
  sample: Sample
  /** The run's editable parameters (so the input-parameter axes still work). */
  params: WorldParams
  /** This ball's start conditions for the run (初期位置 / 初速 input axes). */
  initX: number
  initY: number
  initVx: number
  initVy: number
  /** This ball's mass / charge for the run. */
  mass: number
  charge?: number
  /** Stage-level spring/rope/slope levers (first of each), mirroring `TrialLog`. */
  springK?: number
  ropeLength?: number
  slopeAngle?: number
}

/**
 * Shim a snapshot into the fields the input-parameter (入力) RESULT_METRICS read,
 * so a snapshot plots against the same gravity / friction / mass / 初期* axes as a
 * trial. Only the input getters touch this object, so the outcome fields are filler
 * to satisfy the `TrialLog` shape.
 */
function inputShim(s: Snapshot): TrialLog {
  return {
    id: s.id,
    stageId: s.stageId,
    params: s.params,
    success: true,
    posX: 0,
    posY: 0,
    dispX: 0,
    dispY: 0,
    maxSpeed: 0,
    initX: s.initX,
    initY: s.initY,
    initVx: s.initVx,
    initVy: s.initVy,
    mass: s.mass,
    ...(s.charge !== undefined ? { charge: s.charge } : {}),
    ...(s.springK !== undefined ? { springK: s.springK } : {}),
    ...(s.ropeLength !== undefined ? { ropeLength: s.ropeLength } : {}),
    ...(s.slopeAngle !== undefined ? { slopeAngle: s.slopeAngle } : {}),
    duration: 0,
    hitHazard: false,
    dirty: false,
  }
}

/**
 * Axes for the snapshot dataset: every instantaneous realtime quantity (read from
 * the captured sample, gated by observation level) plus the input-parameter axes
 * (identical to the results chart's 入力 group, gated by the unlocked editable). So
 * a snapshot can be plotted as e.g. 速さ vs 時間 or 速さ vs 重力 — a real-experiment
 * reading at a chosen instant. Reuses the existing metric definitions, so it stays
 * in sync as those grow.
 */
export const SNAPSHOT_METRICS: Metric<Snapshot>[] = [
  ...REALTIME_METRICS.map((m) => ({ ...m, get: (s: Snapshot) => m.get(s.sample) })),
  ...RESULT_METRICS.filter((m) => m.group === RESULT_INPUT_GROUP).map((m) => ({
    ...m,
    get: (s: Snapshot) => m.get(inputShim(s)),
  })),
]

/** This stage's snapshots for the chart's selected ball. */
export function snapshotsFor(
  snapshots: Snapshot[],
  stageId: number,
  ballIndex: number,
): Snapshot[] {
  return snapshots.filter((s) => s.stageId === stageId && s.ballIndex === ballIndex)
}
