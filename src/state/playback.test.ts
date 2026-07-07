import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createLoop } from '@/sim/loop'
import { useGame } from './store'
import { useProgress } from './progress'

// --- A-1: playback speed (loop) ------------------------------------------
// The loop scales *simulated* time by the speed multiplier; every step is still
// a fixed 1/60 s, so the physics sequence is unchanged — only how many steps a
// wall-clock frame consumes changes (slow-mo / fast). We drive the loop with a
// fake clock + RAF so the accounting is deterministic.
describe('loop playback speed (A-1)', () => {
  let rafCb: FrameRequestCallback | null = null
  const realRaf = globalThis.requestAnimationFrame
  const realCaf = globalThis.cancelAnimationFrame
  const realNow = performance.now

  beforeEach(() => {
    rafCb = null
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      rafCb = cb
      return 1
    }) as typeof requestAnimationFrame
    globalThis.cancelAnimationFrame = (() => {}) as typeof cancelAnimationFrame
    performance.now = () => 0
  })
  afterEach(() => {
    globalThis.requestAnimationFrame = realRaf
    globalThis.cancelAnimationFrame = realCaf
    performance.now = realNow
  })

  const frame = (nowMs: number) => {
    if (!rafCb) throw new Error('no frame scheduled')
    rafCb(nowMs)
  }

  it('runs more steps at higher speed for the same elapsed time', () => {
    const stepsFor = (speed: number) => {
      let steps = 0
      const loop = createLoop(
        () => steps++,
        () => {},
        () => speed,
      )
      loop.start()
      frame(20) // 20 ms wall-clock → 0.02 s simulated at 1×
      return steps
    }
    expect(stepsFor(1)).toBe(1) // 0.02 s ≥ one 1/60 s step
    expect(stepsFor(2)).toBe(2) // 2× packs two steps into the same frame
    expect(stepsFor(0.5)).toBe(0) // slow-mo: not enough accumulated for a step yet
  })

  it('slow-mo accumulates leftover time across frames', () => {
    let steps = 0
    const loop = createLoop(
      () => steps++,
      () => {},
      () => 0.5,
    )
    loop.start()
    frame(20) // acc 0.01 s → 0 steps
    expect(steps).toBe(0)
    frame(40) // +0.01 s → acc 0.02 s → 1 step
    expect(steps).toBe(1)
  })
})

// --- A-1: frame stepping (store) -----------------------------------------
describe('frame stepping (A-1)', () => {
  beforeEach(() => {
    useProgress.setState({
      clearedStages: [],
      observationLevel: 2,
      editables: ['gravity', 'friction', 'initialPosition', 'initialVelocity'],
      caps: { gravityMax: 2, frictionMax: 1, velocityMax: 8, massMax: 5, springKMax: 20 },
    })
    useGame.getState().loadStage(1)
  })

  it('stepOnce from idle starts a paused trial and advances exactly one step', () => {
    useGame.getState().stepOnce()
    const s = useGame.getState()
    expect(s.status).toBe('paused')
    expect(s.world.time).toBeCloseTo(1 / 60, 10)
    expect(s.liveSeries.length).toBe(1)
  })

  it('frame steps reproduce running ticks exactly (determinism)', () => {
    const N = 20
    // Reference: a normal run advanced N ticks.
    useGame.getState().run()
    for (let i = 0; i < N; i++) useGame.getState().tick()
    const ref = { ...useGame.getState().world.balls[0].position }
    useGame.getState().reset()

    // Same count reached by manual frame stepping from idle.
    for (let i = 0; i < N; i++) useGame.getState().stepOnce()
    const stepped = useGame.getState().world.balls[0].position
    expect(stepped.x).toBeCloseTo(ref.x, 10)
    expect(stepped.y).toBeCloseTo(ref.y, 10)
  })

  it('resuming after frame stepping keeps the same trial running', () => {
    useGame.getState().stepOnce()
    expect(useGame.getState().status).toBe('paused')
    useGame.getState().run() // resume, not a fresh start
    expect(useGame.getState().status).toBe('running')
    // liveSeries is preserved (not cleared) when resuming a paused trial.
    expect(useGame.getState().liveSeries.length).toBeGreaterThanOrEqual(1)
    useGame.getState().reset()
  })

  it('setPlaybackSpeed clamps to a positive range', () => {
    useGame.getState().setPlaybackSpeed(10)
    expect(useGame.getState().playbackSpeed).toBe(4)
    useGame.getState().setPlaybackSpeed(0)
    expect(useGame.getState().playbackSpeed).toBe(0.1)
    useGame.getState().setPlaybackSpeed(0.5)
    expect(useGame.getState().playbackSpeed).toBe(0.5)
  })
})

// --- A-3 / A-4: observation view tools (display-only state) ---------------
describe('observation view tools (A-3 strobe / A-4 reference frame)', () => {
  beforeEach(() => {
    useProgress.setState({ observationLevel: 2 })
    useGame.getState().loadStage(1)
  })

  it('toggles the strobe flag', () => {
    expect(useGame.getState().strobe).toBe(false)
    useGame.getState().setStrobe(true)
    expect(useGame.getState().strobe).toBe(true)
  })

  it('sets the reference frame and resets it to ground on stage load', () => {
    useGame.getState().loadStage(12) // a two-ball stage
    const ballId = useGame.getState().world.balls[0].id
    useGame.getState().setReferenceFrame(ballId)
    expect(useGame.getState().referenceFrameId).toBe(ballId)
    // Loading another stage clears it (ball ids are stage-specific).
    useGame.getState().loadStage(1)
    expect(useGame.getState().referenceFrameId).toBeNull()
  })

  it('switches the free-body view (component forces vs. resultant)', () => {
    // Defaults to the individual component forces.
    expect(useGame.getState().forceView).toBe('components')
    useGame.getState().setForceView('resultant')
    expect(useGame.getState().forceView).toBe('resultant')
    // It is a display preference, so it survives a stage load (unlike per-stage state).
    useGame.getState().loadStage(12)
    expect(useGame.getState().forceView).toBe('resultant')
    useGame.getState().setForceView('components')
    expect(useGame.getState().forceView).toBe('components')
  })
})

// --- A-2: timeline scrub (store) -----------------------------------------
// The scrub reviews a stopped run's recorded liveSeries (display only); the
// slider bound `scrubMax` is updated at stop transitions, never per frame.
describe('timeline scrub (A-2)', () => {
  beforeEach(() => {
    useProgress.setState({
      clearedStages: [],
      observationLevel: 2,
      editables: ['gravity', 'friction', 'initialPosition', 'initialVelocity'],
      caps: { gravityMax: 2, frictionMax: 1, velocityMax: 8, massMax: 5, springKMax: 20 },
    })
    useGame.getState().loadStage(1)
  })

  it('frame-stepping grows the scrub bound to the recorded samples', () => {
    expect(useGame.getState().scrubMax).toBe(0)
    useGame.getState().stepOnce() // 1 sample → index 0
    expect(useGame.getState().scrubMax).toBe(0)
    useGame.getState().stepOnce() // 2 samples → index 1
    expect(useGame.getState().scrubMax).toBe(1)
    expect(useGame.getState().scrubIndex).toBeNull() // shows the latest frame live
  })

  it('setScrubIndex clamps to the recorded range and null returns to live', () => {
    useGame.getState().stepOnce()
    useGame.getState().stepOnce() // scrubMax = 1
    useGame.getState().setScrubIndex(5)
    expect(useGame.getState().scrubIndex).toBe(1) // clamped to scrubMax
    useGame.getState().setScrubIndex(-3)
    expect(useGame.getState().scrubIndex).toBe(0) // clamped to 0
    useGame.getState().setScrubIndex(null)
    expect(useGame.getState().scrubIndex).toBeNull()
  })

  it('pausing exposes the samples so far for scrubbing', () => {
    useGame.getState().run()
    for (let i = 0; i < 5; i++) useGame.getState().tick()
    useGame.getState().pause()
    const s = useGame.getState()
    expect(s.status).toBe('paused')
    expect(s.scrubMax).toBe(s.liveSeries.length - 1)
    expect(s.scrubMax).toBeGreaterThan(0)
    useGame.getState().reset()
  })

  it('resuming, resetting and stage load clear the scrub state', () => {
    useGame.getState().stepOnce()
    useGame.getState().stepOnce()
    useGame.getState().setScrubIndex(0)
    expect(useGame.getState().scrubIndex).toBe(0)

    // Resuming drops the scrub (back to live) and keeps the run going.
    useGame.getState().run()
    expect(useGame.getState().scrubIndex).toBeNull()
    useGame.getState().pause()
    useGame.getState().reset()
    expect(useGame.getState().scrubIndex).toBeNull()
    expect(useGame.getState().scrubMax).toBe(0)

    // A fresh run from idle also starts with no scrub bound.
    useGame.getState().run()
    expect(useGame.getState().scrubMax).toBe(0)
    useGame.getState().reset()

    useGame.getState().loadStage(2)
    expect(useGame.getState().scrubIndex).toBeNull()
    expect(useGame.getState().scrubMax).toBe(0)
  })
})

// --- Multi-body trajectory trails (store) --------------------------------
describe('per-ball trajectory trails', () => {
  beforeEach(() => {
    useProgress.setState({ observationLevel: 5 })
    useGame.getState().loadStage(12) // a two-ball stage
  })

  it('records one position trail per ball, growing each step, cleared on reset', () => {
    expect(useGame.getState().liveTrails).toEqual([])
    useGame.getState().run()
    const nBalls = useGame.getState().world.balls.length
    expect(nBalls).toBeGreaterThan(1)
    for (let i = 0; i < 5; i++) useGame.getState().tick()
    const trails = useGame.getState().liveTrails
    expect(trails.length).toBe(nBalls)
    for (const t of trails) expect(t.length).toBe(5)
    // Each trail tracks its own ball's latest position.
    const balls = useGame.getState().world.balls
    trails.forEach((t, i) => {
      expect(t[t.length - 1].x).toBeCloseTo(balls[i].position.x, 10)
      expect(t[t.length - 1].y).toBeCloseTo(balls[i].position.y, 10)
    })
    useGame.getState().reset()
    expect(useGame.getState().liveTrails).toEqual([])
  })

  it('trajectory is a toggleable overlay (default on)', () => {
    expect(useGame.getState().overlayVisible.trajectory).toBe(true)
    useGame.getState().setOverlayVisible('trajectory', false)
    expect(useGame.getState().overlayVisible.trajectory).toBe(false)
    useGame.getState().setOverlayVisible('trajectory', true)
  })
})

// --- A-5: measurement ruler (store) --------------------------------------
describe('measurement ruler (A-5)', () => {
  beforeEach(() => {
    useProgress.setState({ observationLevel: 2 })
    useGame.getState().loadStage(1)
  })

  it('activating creates a default segment centred on the camera', () => {
    expect(useGame.getState().ruler).toBeNull()
    useGame.getState().setRulerActive(true)
    const { ruler, rulerActive, stage } = useGame.getState()
    expect(rulerActive).toBe(true)
    expect(ruler).not.toBeNull()
    const { center } = stage.camera
    expect((ruler!.a.x + ruler!.b.x) / 2).toBeCloseTo(center.x, 6)
    expect(ruler!.a.y).toBeCloseTo(center.y, 6)
    expect(ruler!.b.y).toBeCloseTo(center.y, 6)
    expect(ruler!.b.x).toBeGreaterThan(ruler!.a.x)
  })

  it('deactivating keeps the segment so re-activating reuses it', () => {
    useGame.getState().setRulerActive(true)
    const seg = useGame.getState().ruler
    useGame.getState().setRulerActive(false)
    expect(useGame.getState().rulerActive).toBe(false)
    expect(useGame.getState().ruler).toEqual(seg) // preserved
    useGame.getState().setRulerActive(true)
    expect(useGame.getState().ruler).toEqual(seg) // reused, not replaced
  })

  it('setRuler updates and clears the segment', () => {
    useGame.getState().setRuler({ a: { x: 0, y: 0 }, b: { x: 3, y: 4 } })
    expect(useGame.getState().ruler).toEqual({ a: { x: 0, y: 0 }, b: { x: 3, y: 4 } })
    useGame.getState().setRuler(null)
    expect(useGame.getState().ruler).toBeNull()
  })

  it('loadStage resets the ruler (its coords are stage-specific)', () => {
    useGame.getState().setRulerActive(true)
    expect(useGame.getState().ruler).not.toBeNull()
    useGame.getState().loadStage(2)
    expect(useGame.getState().ruler).toBeNull()
    expect(useGame.getState().rulerActive).toBe(false)
  })
})

// --- Graph axis selection carries over across stages (#3) ----------------
describe('graph axis selection (#3)', () => {
  beforeEach(() => {
    useProgress.setState({
      observationLevel: 5,
      editables: ['gravity', 'friction', 'initialPosition', 'initialVelocity', 'mass'],
    })
    useGame.getState().loadStage(1)
  })

  it('keeps the chosen realtime/result axes when switching stages', () => {
    useGame.getState().setRealtimeAxis('x', 'x')
    useGame.getState().setRealtimeAxis('y', 'ke')
    useGame.getState().setResultAxis('x', 'gravityG')
    useGame.getState().setResultAxis('y', 'maxSpeed')

    useGame.getState().loadStage(2) // a different stage
    const s = useGame.getState()
    expect(s.realtimeAxisX).toBe('x')
    expect(s.realtimeAxisY).toBe('ke')
    expect(s.resultAxisX).toBe('gravityG')
    expect(s.resultAxisY).toBe('maxSpeed')
  })
})

// --- First-clear notice resume (#2) --------------------------------------
describe('first-clear notice resume (#2)', () => {
  beforeEach(() => useProgress.getState().reset())

  it('dismissReward (つづける) clears the notice and resumes the paused run', () => {
    useGame.getState().enterStage(1)
    useGame.getState().setInitialPosition({ x: 0, y: 6.5 }) // drop straight into the goal
    useGame.getState().run()
    let ticks = 0
    while (!useGame.getState().cleared && ticks < 2000) {
      useGame.getState().tick()
      ticks++
    }
    expect(useGame.getState().status).toBe('paused') // first clear pauses for the notice
    expect(useGame.getState().pendingReward).not.toBeNull()

    useGame.getState().dismissReward()
    const s = useGame.getState()
    expect(s.pendingReward).toBeNull()
    expect(s.status).toBe('running') // motion resumes on つづける
    useGame.getState().reset()
  })
})

// --- Clearing accumulated experiment data (#1) ---------------------------
describe('clearing accumulated experiment data (#1)', () => {
  beforeEach(() => {
    useProgress.setState({
      clearedStages: [],
      observationLevel: 2,
      editables: ['gravity', 'friction', 'initialPosition'],
    })
    useGame.getState().loadStage(1)
  })

  it('clearTrials(stageId) removes that stage’s logged trials', () => {
    useGame.getState().run()
    for (let i = 0; i < 3; i++) useGame.getState().tick()
    useGame.getState().reset() // finalizes the in-progress trial into the log
    const stageId = useGame.getState().stage.id
    expect(useGame.getState().log.some((t) => t.stageId === stageId)).toBe(true)

    useGame.getState().clearTrials(stageId)
    expect(useGame.getState().log.filter((t) => t.stageId === stageId)).toEqual([])
  })

  it('clearTrials() with no id wipes the whole log', () => {
    useGame.getState().run()
    for (let i = 0; i < 3; i++) useGame.getState().tick()
    useGame.getState().reset()
    expect(useGame.getState().log.length).toBeGreaterThan(0)
    useGame.getState().clearTrials()
    expect(useGame.getState().log).toEqual([])
  })
})
