import { beforeEach, describe, expect, it } from 'vitest'
import { getStage, getStageData, type StageData } from '@/stages'
import { decodeStageData, encodeStageData } from '@/stages'
import { useGame } from './store'
import { useProgress } from './progress'

/** Drive the live world from a clean start until it clears or fails. A clear no
 *  longer stops the run, so break on the `cleared` flag (not the status); the
 *  leading reset makes each call self-contained (so re-runs stay deterministic). */
function runUntilDone(maxTicks = 2000): void {
  useGame.getState().reset()
  useGame.getState().run()
  for (let i = 0; i < maxTicks; i++) {
    const g = useGame.getState()
    if (g.cleared || g.status === 'failed') break
    g.tick()
  }
}

/** A valid standalone stage for the sharing path (not in the STAGES registry). */
function sharedStage(): StageData {
  return {
    id: 999,
    title: '共有ステージ',
    theme: '共有',
    learningGoal: 'ねらい',
    objective: 'ゴールへ',
    observationLevel: 1,
    initialParams: { gravityG: 1, gravityEnabled: true, friction: 0 },
    positionRange: { min: { x: -5, y: 1 }, max: { x: 5, y: 7 } },
    camera: { center: { x: 0, y: 3 }, metersWide: 14 },
    balls: [{ id: 'ball', position: { x: 0, y: 5 }, radius: 0.3 }],
    statics: [
      { id: 'floor', type: 'wall', position: { x: 0, y: -0.5 }, half: { x: 8, y: 0.5 } },
      { id: 'goal', type: 'goal', position: { x: 0, y: 0.8 }, half: { x: 1, y: 0.8 } },
    ],
    extraGoals: [],
  }
}

/** A standalone stage whose ball falls straight into a hazard (gravity on, goal
 *  off to the side so it never clears). For the "hazard stops the run" path. */
function hazardStage(): StageData {
  return {
    id: 998,
    title: 'ハザード',
    theme: 'ハザード',
    learningGoal: 'ねらい',
    objective: '危険を避ける',
    observationLevel: 1,
    initialParams: { gravityG: 9.8, gravityEnabled: true, friction: 0 },
    camera: { center: { x: 0, y: 3 }, metersWide: 14 },
    balls: [{ id: 'ball', position: { x: 0, y: 6 }, radius: 0.3 }],
    statics: [
      { id: 'haz', type: 'hazard', position: { x: 0, y: 0.5 }, half: { x: 3, y: 0.5 } },
      { id: 'goal', type: 'goal', position: { x: 6, y: 0.8 }, half: { x: 1, y: 0.8 } },
    ],
    extraGoals: [],
  }
}

describe('first clear pauses to announce unlocks; re-clear keeps running; hazard stops', () => {
  beforeEach(() => useProgress.getState().reset())

  it('the first clear raises the cleared flag + effect, pauses, and surfaces the unlock notice', () => {
    useGame.getState().enterStage(1)
    useGame.getState().setInitialPosition({ x: 0, y: 6.5 }) // drag the ball over the goal
    useGame.getState().run()
    let ticks = 0
    while (!useGame.getState().cleared && ticks < 2000) {
      useGame.getState().tick()
      ticks++
    }
    const g = useGame.getState()
    expect(g.cleared).toBe(true)
    expect(g.status).toBe('paused') // first clear pauses so the player can read the notice
    expect(g.clearEffect).not.toBeNull() // celebration burst trigger is set
    expect(g.pendingReward).not.toBeNull() // unlock notice (next stage + Lv2 + gravity)
    expect(g.pendingReward!.unlocks.length).toBeGreaterThan(0)
    expect(useProgress.getState().clearedStages).toContain(1) // recorded once

    // Ticking further neither re-records the clear nor changes the paused state.
    const logLen = useGame.getState().log.length
    for (let i = 0; i < 30; i++) useGame.getState().tick()
    expect(useGame.getState().status).toBe('paused')
    expect(useGame.getState().log.length).toBe(logLen)
  })

  it('a re-clear of an already-cleared stage keeps running (no pause / notice)', () => {
    useProgress.getState().clearStage(1) // already cleared once before
    useGame.getState().enterStage(1)
    useGame.getState().setInitialPosition({ x: 0, y: 6.5 })
    useGame.getState().run()
    let ticks = 0
    while (!useGame.getState().cleared && ticks < 2000) {
      useGame.getState().tick()
      ticks++
    }
    const g = useGame.getState()
    expect(g.cleared).toBe(true)
    expect(g.status).toBe('running') // not the first clear → the run continues
    expect(g.pendingReward).toBeNull()
  })

  it('a hazard still stops the run as failed', () => {
    useGame.getState().loadSharedStage(hazardStage())
    useGame.getState().run()
    let ticks = 0
    while (useGame.getState().status === 'running' && ticks < 2000) {
      useGame.getState().tick()
      ticks++
    }
    const g = useGame.getState()
    expect(g.status).toBe('failed')
    expect(g.cleared).toBe(false)
    expect(g.clearEffect).toBeNull()
  })
})

describe('sandbox mode (B-1)', () => {
  beforeEach(() => useProgress.getState().reset()) // base abilities only

  it('mirrors the player’s earned progression (no god-mode)', () => {
    // Base abilities only: the sandbox shows the same low observation level and
    // only the owned levers — not everything.
    useGame.getState().enterSandbox(2)
    let g = useGame.getState()
    expect(g.sandbox).toBe(true)
    expect(g.view).toBe('play')
    expect(g.observationLevel).toBe(1)
    expect(g.observation.energy).toBe(false)
    expect(g.editable.friction).toBe(false)
    expect(g.editable.mass).toBe(false)
    expect(g.editable.charge).toBe(false)
    // Initial position still needs the stage to declare a placement range.
    expect(g.editable.initialPosition).toBe(!!getStage(2).positionRange)

    // Earning abilities (here via the debug unlock) lifts the sandbox too: it
    // ignores the stage's lockedEditable, so every owned lever shows.
    useProgress.getState().unlockAllDebug()
    useGame.getState().enterSandbox(2)
    g = useGame.getState()
    expect(g.observationLevel).toBe(5)
    expect(g.observation.energy).toBe(true)
    expect(g.editable.friction).toBe(true)
    expect(g.editable.mass).toBe(true)
    expect(g.editable.charge).toBe(true)
    expect(g.editable.springK).toBe(true)
  })

  it('switching stages preserves sandbox; entering a stage leaves it', () => {
    useGame.getState().enterSandbox(2)
    useGame.getState().loadStage(3)
    expect(useGame.getState().sandbox).toBe(true)

    useGame.getState().enterStage(1)
    expect(useGame.getState().sandbox).toBe(false)
    useGame.getState().goToMap()
    expect(useGame.getState().sandbox).toBe(false)
  })

  it('clearing a goal in sandbox writes nothing to progression', () => {
    useGame.getState().enterSandbox(1)
    useGame.getState().toggleGravity(true) // let the ball fall into the goal
    useGame.getState().setInitialPosition({ x: 0, y: 6.5 }) // drag the ball over the goal
    runUntilDone()
    expect(useGame.getState().cleared).toBe(true)
    const p = useProgress.getState()
    expect(p.clearedStages).not.toContain(1)
    expect(p.bestTimes[1]).toBeUndefined()
    expect(p.observationLevel).toBe(1) // reward not applied
    expect(p.extraGoalsDone).toEqual([])
    // A clear banner still appears, but never flagged as a record.
    expect(useGame.getState().lastClear?.isBest).toBe(false)
  })
})

describe('sandbox in-game editor', () => {
  beforeEach(() => useProgress.getState().reset())

  it('exposes raw stage data as a fresh deep clone', () => {
    const a = getStageData(1)
    const b = getStageData(1)
    expect(a.balls.length).toBeGreaterThan(0)
    expect(a.statics.length).toBeGreaterThan(0)
    expect(a).not.toBe(b) // a new clone each call
    a.balls[0].radius = 99
    expect(getStageData(1).balls[0].radius).not.toBe(99) // registry untouched
  })

  it('enters edit mode and seeds the editor document from the stage', () => {
    useGame.getState().enterSandbox(2)
    expect(useGame.getState().sandboxEditing).toBe(true) // authoring-first: opens in 編集
    expect(useGame.getState().sandboxData?.id).toBe(2)
    useGame.getState().enterSandboxEdit()
    expect(useGame.getState().sandboxEditing).toBe(true)
    expect(useGame.getState().status).toBe('idle') // any run is stopped
  })

  it('runs an edited scene live while keeping the editor seed intact', () => {
    useGame.getState().enterSandbox(1)
    const seed = structuredClone(useGame.getState().sandboxData!)
    const before = useGame.getState().world.balls.length
    const edited: StageData = {
      ...seed,
      balls: [...seed.balls, { id: 'extra', position: { x: 2, y: 4 }, radius: 0.3 }],
    }
    useGame.getState().enterSandboxEdit()
    useGame.getState().runSandboxData(edited)
    const g = useGame.getState()
    expect(g.sandboxEditing).toBe(false) // back in 実験
    expect(g.sandbox).toBe(true) // still sandbox
    expect(g.world.balls.length).toBe(before + 1) // the edit is live
    // The seed (used to re-open the editor) is not overwritten by a run.
    expect(g.sandboxData?.balls.length).toBe(seed.balls.length)
  })

  it('clearing an edited sandbox scene writes nothing to progression', () => {
    useGame.getState().enterSandbox(1)
    useGame.getState().runSandboxData(structuredClone(useGame.getState().sandboxData!))
    useGame.getState().toggleGravity(true)
    useGame.getState().setInitialPosition({ x: 0, y: 6.5 }) // drag the ball over the goal
    runUntilDone()
    expect(useGame.getState().cleared).toBe(true)
    expect(useProgress.getState().clearedStages).not.toContain(1)
  })

  it('leaving the sandbox clears the editor state', () => {
    useGame.getState().enterSandbox(1)
    useGame.getState().enterSandboxEdit()
    useGame.getState().goToMap()
    const g = useGame.getState()
    expect(g.sandbox).toBe(false)
    expect(g.sandboxEditing).toBe(false)
    expect(g.sandboxData).toBeNull()
  })
})

describe('challenge scoring (B-3)', () => {
  beforeEach(() => useProgress.getState().reset())

  it('a real clear records the time and flags a new best', () => {
    useGame.getState().enterStage(1)
    useGame.getState().setInitialPosition({ x: 0, y: 6.5 }) // drag the ball over the goal
    runUntilDone()
    expect(useGame.getState().cleared).toBe(true)
    expect(useGame.getState().status).toBe('paused') // first clear pauses for the unlock notice
    const time = useGame.getState().lastClear!.time
    expect(useProgress.getState().clearedStages).toContain(1)
    expect(useProgress.getState().bestTimes[1]).toBeCloseTo(time, 10)
    expect(useGame.getState().lastClear!.isBest).toBe(true)

    // An identical (deterministic) re-run ties the record — not a new best — and,
    // being a re-clear, keeps running instead of pausing.
    runUntilDone()
    expect(useGame.getState().status).toBe('running')
    expect(useGame.getState().lastClear!.isBest).toBe(false)
    expect(useProgress.getState().bestTimes[1]).toBeCloseTo(time, 10)
  })
})

describe('shared stage (B-2)', () => {
  beforeEach(() => useProgress.getState().reset())

  it('loads an external stage into sandbox mode without touching progression', () => {
    const data = decodeStageData(encodeStageData(sharedStage()))
    useGame.getState().loadSharedStage(data)
    const g = useGame.getState()
    expect(g.view).toBe('play')
    expect(g.sandbox).toBe(true)
    expect(g.stage.id).toBe(999) // the shared (unregistered) stage is active

    // Clearing it must not award the stage-1 reward via the getStage fallback.
    runUntilDone()
    expect(useGame.getState().cleared).toBe(true)
    expect(useProgress.getState().clearedStages).toEqual([])
    expect(useProgress.getState().observationLevel).toBe(1)
  })
})
