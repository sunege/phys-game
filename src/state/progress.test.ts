import { beforeEach, describe, expect, it } from 'vitest'
import { getStage, STAGES, type StageDef } from '@/stages'
import {
  DEFAULT_CLEAR_COINS,
  INITIAL_PROGRESS,
  migrateProgress,
  resolveEditable,
  resolveEditableStatus,
  useProgress,
} from './progress'

describe('progression', () => {
  beforeEach(() => useProgress.getState().reset())

  it('starts with the base abilities (initial position + the per-object levers)', () => {
    const p = useProgress.getState()
    expect(p.observationLevel).toBe(1)
    // Base = initial position + the ② per-object levers (springK/ropeLength/slopeAngle/
    // fieldZone), which are default-editable (the object's presence is their gate). All
    // other levers are bought in the shop.
    expect(new Set(p.editables)).toEqual(
      new Set(['initialPosition', 'springK', 'ropeLength', 'slopeAngle', 'fieldZone']),
    )
    expect(p.isUnlocked(1)).toBe(true)
  })

  // A player whose progress was persisted before a per-object lever was added to
  // `initialEditables` (e.g. `slopeAngle`) must gain it on migration — otherwise the
  // object stays un-editable in the campaign forever (the bug this guards against).
  it('migration grants the free default-editable levers an old save is missing', () => {
    const stale = { ...INITIAL_PROGRESS, editables: ['initialPosition', 'springK'] as never }
    const migrated = migrateProgress(stale)
    for (const k of INITIAL_PROGRESS.editables) expect(migrated.editables).toContain(k)
    // Idempotent and non-destructive: a previously-bought ① lever survives.
    const withBought = migrateProgress({ ...stale, editables: ['mass'] as never })
    expect(withBought.editables).toContain('mass')
    for (const k of INITIAL_PROGRESS.editables) expect(withBought.editables).toContain(k)
  })

  // These exercise the store *mechanism* (reward applied on clear, unlock gating,
  // no double-apply) by reading the reward from the live stage data rather than
  // hard-coding which stage grants which lever — so redesigning a stage in the
  // editor never breaks them.
  it('clearing a stage applies its reward and unlocks the next', () => {
    const s1 = getStage(1)
    useProgress.getState().clearStage(1)
    const p = useProgress.getState()
    expect(p.clearedStages).toContain(1)
    if (s1.reward?.observationLevel != null) expect(p.observationLevel).toBe(s1.reward.observationLevel)
    expect(p.isUnlocked(1)).toBe(true)
    // A stage gated behind an uncleared prerequisite stays locked.
    const stillLocked = STAGES.find((s) => s.requires != null && !p.clearedStages.includes(s.requires))
    if (stillLocked) expect(p.isUnlocked(stillLocked.id)).toBe(false)
  })

  it('clearing the whole chain reaches Lv5 but does NOT grant levers (those are bought)', () => {
    // Editable levers no longer come from clearing — they are purchased in the shop.
    // So clearing every stage raises observation to Lv5 yet leaves the owned levers
    // exactly at the base set.
    for (const s of STAGES) useProgress.getState().clearStage(s.id)
    const p = useProgress.getState()
    expect(p.observationLevel).toBe(5)
    expect(new Set(p.editables)).toEqual(new Set(INITIAL_PROGRESS.editables))
  })

  it('re-clearing a stage does not re-apply its reward (coins paid once)', () => {
    const before = useProgress.getState().coins
    useProgress.getState().clearStage(1)
    const afterFirst = useProgress.getState().coins
    useProgress.getState().clearStage(1)
    const p = useProgress.getState()
    expect(p.clearedStages.filter((id) => id === 1)).toHaveLength(1) // no duplicate
    expect(afterFirst).toBeGreaterThan(before) // first clear paid
    expect(p.coins).toBe(afterFirst) // second clear paid nothing more
  })

  it('exposes every persisted progress field', () => {
    const p = useProgress.getState()
    for (const key of Object.keys(INITIAL_PROGRESS)) {
      expect(p).toHaveProperty(key)
    }
  })
})

describe('extra goals & coins', () => {
  beforeEach(() => useProgress.getState().reset())

  it('awards a goal once, adding its coins', () => {
    useProgress.getState().completeExtraGoal('1:gentle', 5)
    expect(useProgress.getState().coins).toBe(5)
    expect(useProgress.getState().extraGoalsDone).toEqual(['1:gentle'])
    useProgress.getState().completeExtraGoal('1:gentle', 5) // repeat
    expect(useProgress.getState().coins).toBe(5) // not doubled
    expect(useProgress.getState().extraGoalsDone).toEqual(['1:gentle'])
  })

  it('accumulates coins across different goals', () => {
    useProgress.getState().completeExtraGoal('1:gentle', 5)
    useProgress.getState().completeExtraGoal('2:kick', 5)
    expect(useProgress.getState().coins).toBe(10)
    expect(useProgress.getState().extraGoalsDone).toHaveLength(2)
  })
})

describe('stage-clear coins', () => {
  beforeEach(() => useProgress.getState().reset())

  it('pays coins on first clear only (author-set or the default)', () => {
    const expected = getStage(1).reward?.coins ?? DEFAULT_CLEAR_COINS
    useProgress.getState().clearStage(1)
    expect(useProgress.getState().coins).toBe(expected)
    useProgress.getState().clearStage(1) // re-clear awards nothing more
    expect(useProgress.getState().coins).toBe(expected)
  })

  it('accumulates coins across distinct stage clears', () => {
    const c1 = getStage(1).reward?.coins ?? DEFAULT_CLEAR_COINS
    const c2 = getStage(2).reward?.coins ?? DEFAULT_CLEAR_COINS
    useProgress.getState().clearStage(1)
    useProgress.getState().clearStage(2)
    expect(useProgress.getState().coins).toBe(c1 + c2)
  })
})

describe('cap upgrades (shop)', () => {
  beforeEach(() => useProgress.getState().reset())

  it('buying spends coins and raises the cap once', () => {
    useProgress.setState({ coins: 15 })
    useProgress.getState().buyUpgrade('gravity-3g')
    const p = useProgress.getState()
    expect(p.coins).toBe(5)
    expect(p.caps.gravityMax).toBe(3)
    expect(p.upgrades).toEqual(['gravity-3g'])
    // Buying again is a no-op (already owned).
    useProgress.getState().buyUpgrade('gravity-3g')
    expect(useProgress.getState().coins).toBe(5)
  })

  it('cannot buy without enough coins', () => {
    useProgress.setState({ coins: 5 })
    useProgress.getState().buyUpgrade('gravity-3g') // costs 10
    const p = useProgress.getState()
    expect(p.coins).toBe(5)
    expect(p.caps.gravityMax).toBe(2)
    expect(p.upgrades).toEqual([])
  })

  it('cannot buy a tier whose prerequisite is unowned', () => {
    useProgress.setState({ coins: 100 })
    useProgress.getState().buyUpgrade('gravity-4g') // requires gravity-3g
    expect(useProgress.getState().caps.gravityMax).toBe(2)
    expect(useProgress.getState().upgrades).toEqual([])
  })

  it('buys tiers in order, chaining the cap up', () => {
    useProgress.setState({ coins: 100 })
    useProgress.getState().buyUpgrade('gravity-3g')
    useProgress.getState().buyUpgrade('gravity-4g')
    const p = useProgress.getState()
    expect(p.caps.gravityMax).toBe(4)
    expect(p.coins).toBe(100 - 10 - 20)
    expect(p.upgrades).toEqual(['gravity-3g', 'gravity-4g'])
  })

  it('raises the initial-speed cap from the base 8 through its tiers', () => {
    useProgress.setState({ coins: 100 })
    expect(useProgress.getState().caps.velocityMax).toBe(8)
    useProgress.getState().buyUpgrade('velocity-12')
    expect(useProgress.getState().caps.velocityMax).toBe(12)
    useProgress.getState().buyUpgrade('velocity-16')
    expect(useProgress.getState().caps.velocityMax).toBe(16)
  })
})

describe('clear-time records (B-3)', () => {
  beforeEach(() => useProgress.getState().reset())

  it('records the first time and keeps only faster ones', () => {
    expect(useProgress.getState().bestTimes[1]).toBeUndefined()
    expect(useProgress.getState().recordClearTime(1, 3.5)).toBe(true) // first
    expect(useProgress.getState().bestTimes[1]).toBe(3.5)
    expect(useProgress.getState().recordClearTime(1, 4.0)).toBe(false) // slower
    expect(useProgress.getState().bestTimes[1]).toBe(3.5)
    expect(useProgress.getState().recordClearTime(1, 2.2)).toBe(true) // faster
    expect(useProgress.getState().bestTimes[1]).toBe(2.2)
  })

  it('keeps records per stage and ignores non-finite times', () => {
    useProgress.getState().recordClearTime(1, 2)
    useProgress.getState().recordClearTime(2, 5)
    expect(useProgress.getState().bestTimes).toEqual({ 1: 2, 2: 5 })
    expect(useProgress.getState().recordClearTime(3, Infinity)).toBe(false)
    expect(useProgress.getState().bestTimes[3]).toBeUndefined()
  })
})

describe('resolveEditable', () => {
  beforeEach(() => useProgress.getState().reset())

  it('enables every unlocked lever the stage does not lock (regardless of clear state)', () => {
    useProgress.setState({
      editables: ['gravity', 'friction', 'initialPosition', 'initialVelocity'],
      clearedStages: [],
    })
    // Pin lock/range so the test exercises the mechanism, not the author's live S2 data.
    const stage: StageDef = {
      ...getStage(2),
      lockedEditable: [],
      positionRange: { min: { x: -5, y: 0 }, max: { x: 5, y: 5 } },
    }
    const e = resolveEditable(stage, useProgress.getState())
    expect(e.gravity).toBe(true)
    expect(e.friction).toBe(true)
    expect(e.initialPosition).toBe(true)
    expect(e.initialVelocity).toBe(true)
  })

  it('treats fieldZone as a per-object lever: enabled when owned, no stage locks it', () => {
    // Owned ⇒ enabled (no stage in the chain locks the field-zone lever).
    useProgress.setState({ editables: ['fieldZone'], clearedStages: [] })
    expect(resolveEditable(getStage(2), useProgress.getState()).fieldZone).toBe(true)
    // Not owned ⇒ disabled.
    useProgress.setState({ editables: ['gravity'], clearedStages: [] })
    expect(resolveEditable(getStage(2), useProgress.getState()).fieldZone).toBe(false)
  })

  it('honors a stage lock even when the player owns the ability (Stage 4 locks gravity)', () => {
    // Permanent: locked on first visit and on revisit alike.
    for (const clearedStages of [[], [4]]) {
      useProgress.setState({
        editables: ['gravity', 'friction', 'initialPosition', 'initialVelocity'],
        clearedStages,
      })
      const e = resolveEditable(getStage(4), useProgress.getState())
      expect(e.gravity).toBe(false) // locked: friction-only puzzle
      expect(e.friction).toBe(true)
    }
  })

  it('leaves an un-owned, non-required lever disabled (even after clearing)', () => {
    useProgress.setState({ editables: ['gravity', 'initialPosition'], clearedStages: [2] })
    // Neutralize requiredEditables so this checks pure ownership gating (required
    // levers are covered by the requiredFree test below).
    const stage: StageDef = { ...getStage(2), requiredEditables: [], lockedEditable: [] }
    const e = resolveEditable(stage, useProgress.getState())
    expect(e.friction).toBe(false) // not owned, not required ⇒ must be bought
    expect(e.initialVelocity).toBe(false)
    expect(e.mass).toBe(false)
    expect(e.restitution).toBe(false)
  })

  it('keeps a required lever free even when the player does not own it (requiredFree)', () => {
    useProgress.setState({ editables: ['initialPosition'], clearedStages: [] })
    const stage: StageDef = {
      ...getStage(2),
      requiredEditables: ['initialVelocity'],
      lockedEditable: [],
    }
    const e = resolveEditable(stage, useProgress.getState())
    expect(e.initialVelocity).toBe(true) // required ⇒ free here, so the goal is solvable
    expect(e.friction).toBe(false) // not required, not owned ⇒ still must be bought
  })

  it('enables per-body levers (mass/restitution/charge) once unlocked, with no per-stage gate', () => {
    useProgress.setState({ editables: ['mass', 'restitution', 'charge'], clearedStages: [] })
    const e = resolveEditable(getStage(2), useProgress.getState())
    expect(e.mass).toBe(true)
    expect(e.restitution).toBe(true)
    expect(e.charge).toBe(true)
    // A stage can still lock them explicitly.
    const locked = resolveEditable(
      { ...getStage(2), lockedEditable: ['mass'] },
      useProgress.getState(),
    )
    expect(locked.mass).toBe(false)
    expect(locked.restitution).toBe(true)
  })

  it('enables the uniform-field levers (electric/magnetic) once unlocked', () => {
    useProgress.setState({ editables: ['electricField', 'magneticField'], clearedStages: [] })
    const e = resolveEditable(getStage(2), useProgress.getState())
    expect(e.electricField).toBe(true)
    expect(e.magneticField).toBe(true)
    const locked = resolveEditable(
      { ...getStage(2), lockedEditable: ['magneticField'] },
      useProgress.getState(),
    )
    expect(locked.electricField).toBe(true)
    expect(locked.magneticField).toBe(false)
  })

  it('makes a lever buyable only after its teaching stage is cleared (electric field)', () => {
    useProgress.setState({ ...INITIAL_PROGRESS, coins: 100 })
    // electricField's teaching stage is S17 (the stage whose requiredEditables lists
    // it — derived dynamically). Before clearing it, the lever can't be bought.
    expect(useProgress.getState().buyUpgrade('lever-electricField')).toBe(false)
    expect(useProgress.getState().editables).not.toContain('electricField')
    // Clear S17 ⇒ the shop product unlocks ⇒ buying it grants the lever.
    useProgress.getState().clearStage(17)
    expect(useProgress.getState().buyUpgrade('lever-electricField')).toBe(true)
    expect(useProgress.getState().editables).toContain('electricField')
  })

  it('treats rope length as a default-editable per-object lever (owned from the start)', () => {
    useProgress.setState({ ...INITIAL_PROGRESS })
    // ② per-object: owned from the start, gated only by the rope's presence + locks.
    expect(useProgress.getState().editables).toContain('ropeLength')
    // Editable on the pendulum stage (S19 requires it and doesn't lock it).
    const e = resolveEditable(getStage(19), useProgress.getState())
    expect(e.ropeLength).toBe(true)
  })

  it('unlocks the pulley stage (S20) after S19; mass is its only editable lever', () => {
    useProgress.setState({ ...INITIAL_PROGRESS })
    expect(useProgress.getState().isUnlocked(20)).toBe(false)
    useProgress.getState().clearStage(10) // reward: mass lever (the pulley lever)
    useProgress.getState().clearStage(19) // S20 requires 19
    expect(useProgress.getState().isUnlocked(20)).toBe(true)
    // S20 needs no new lever: mass (already owned) is the only one it leaves open.
    const e = resolveEditable(getStage(20), useProgress.getState())
    expect(e.mass).toBe(true)
    expect(e.gravity).toBe(false) // everything but mass is locked on this stage
  })

  it('unlocks the movable-pulley stage (S21) after S20; mass is its only editable lever', () => {
    useProgress.setState({ ...INITIAL_PROGRESS })
    expect(useProgress.getState().isUnlocked(21)).toBe(false)
    useProgress.getState().clearStage(10) // reward: mass lever (the only lever S21 needs)
    useProgress.getState().clearStage(20) // S21 requires 20
    expect(useProgress.getState().isUnlocked(21)).toBe(true)
    const e = resolveEditable(getStage(21), useProgress.getState())
    expect(e.mass).toBe(true)
    expect(e.gravity).toBe(false) // everything but mass is locked on this stage
  })

  it('applies a per-ball lock only to the selected ball, only to its per-body levers', () => {
    useProgress.setState({
      editables: ['gravity', 'mass', 'charge', 'initialPosition', 'initialVelocity'],
      clearedStages: [],
    })
    // Stage with ball "b1" locking mass+charge; ball "b2" unrestricted. Pin the
    // stage-wide lock/range so the test doesn't depend on the author's S2 data.
    const stage: StageDef = {
      ...getStage(2),
      lockedEditable: [],
      positionRange: { min: { x: -5, y: 0 }, max: { x: 5, y: 5 } },
      lockedEditablePerBall: { b1: ['mass', 'charge'] },
    }

    // Selecting the locked ball hides its per-body levers...
    const b1 = resolveEditable(stage, useProgress.getState(), 'b1')
    expect(b1.mass).toBe(false)
    expect(b1.charge).toBe(false)
    expect(b1.initialPosition).toBe(true) // not in this ball's lock
    expect(b1.gravity).toBe(true) // global lever — never per-ball locked

    // ...while another ball keeps them.
    const b2 = resolveEditable(stage, useProgress.getState(), 'b2')
    expect(b2.mass).toBe(true)
    expect(b2.charge).toBe(true)

    // No selected ball ⇒ no per-ball lock applied (bit-invariant default).
    const none = resolveEditable(stage, useProgress.getState())
    expect(none.mass).toBe(true)
    expect(none.charge).toBe(true)
  })
})

describe('resolveEditableStatus', () => {
  beforeEach(() => useProgress.getState().reset())

  it("marks an owned, unlocked lever 'editable' and a not-yet-owned one 'locked'", () => {
    useProgress.setState({ editables: ['gravity', 'initialPosition'], clearedStages: [] })
    // Pin a placement range so initialPosition is applicable.
    const stage: StageDef = {
      ...getStage(2),
      lockedEditable: [],
      positionRange: { min: { x: -5, y: 0 }, max: { x: 5, y: 5 } },
    }
    const st = resolveEditableStatus(
      { ...stage, requiredEditables: [] }, // neutralize requiredFree for pure ownership
      useProgress.getState(),
    )
    expect(st.gravity).toBe('editable')
    expect(st.initialPosition).toBe('editable')
    // Not owned, but the stage doesn't forbid them ⇒ shown as 'locked' (buyable).
    expect(st.friction).toBe('locked')
    expect(st.mass).toBe('locked')
    expect(st.initialVelocity).toBe('locked')
  })

  it("hides an author-locked lever, even when the player owns it", () => {
    useProgress.setState({ editables: ['gravity', 'friction'], clearedStages: [] })
    const stage: StageDef = { ...getStage(2), lockedEditable: ['gravity'] }
    const st = resolveEditableStatus(stage, useProgress.getState())
    expect(st.gravity).toBe('hidden') // forbidden for this scene
    expect(st.friction).toBe('editable')
  })

  it("hides initialPosition when the stage declares no placement range", () => {
    useProgress.setState({ editables: ['initialPosition'], clearedStages: [] })
    const stage: StageDef = { ...getStage(2), positionRange: undefined }
    expect(resolveEditableStatus(stage, useProgress.getState()).initialPosition).toBe('hidden')
  })

  it("sandbox ignores author locks: a forbidden-but-owned lever is 'editable'", () => {
    useProgress.setState({ editables: ['gravity'], clearedStages: [] })
    const stage: StageDef = { ...getStage(2), lockedEditable: ['gravity'] }
    // Campaign hides it; sandbox exposes every owned lever.
    expect(resolveEditableStatus(stage, useProgress.getState()).gravity).toBe('hidden')
    expect(resolveEditableStatus(stage, useProgress.getState(), null, true).gravity).toBe('editable')
    // Still 'locked' (not 'editable') in sandbox when unowned.
    expect(resolveEditableStatus(stage, useProgress.getState(), null, true).friction).toBe('locked')
  })

  it("projects to resolveEditable (editable ⇔ state === 'editable')", () => {
    useProgress.setState({
      editables: ['gravity', 'initialPosition', 'mass'],
      clearedStages: [],
    })
    const stage: StageDef = {
      ...getStage(2),
      lockedEditable: ['mass'],
      positionRange: { min: { x: -5, y: 0 }, max: { x: 5, y: 5 } },
    }
    const st = resolveEditableStatus(stage, useProgress.getState())
    const e = resolveEditable(stage, useProgress.getState())
    for (const k of Object.keys(e) as (keyof typeof e)[]) {
      expect(e[k]).toBe(st[k] === 'editable')
    }
  })
})
