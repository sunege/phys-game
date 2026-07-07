import { describe, expect, it } from 'vitest'
import { getStage } from '@/stages'
import { canonicalTeachingStage } from './progress'
import { buildRewardNotice } from './reward-notice'

describe('buildRewardNotice', () => {
  it('uses the stage title (not the shorter theme) for the heading', () => {
    // S2 has title「速度の帯」but theme「速度」— the panel must show the title so
    // editing the JSON title is what reflects in the notice.
    const s2 = getStage(2)
    expect(s2.title).not.toBe(s2.theme) // guard: the two genuinely differ here
    expect(buildRewardNotice(s2, 1).stageTitle).toBe(s2.title)
  })

  it('omits the observation item when the level does not actually rise', () => {
    // A player already at Lv2 clearing S1 gains no new observation scope. S1 is not
    // any lever's teaching stage, so no purchase unlock either — just the next
    // stage and the first-clear coins.
    const n = buildRewardNotice(getStage(1), 2)
    expect(n.unlocks.map((u) => u.kind)).toEqual(['stage', 'coins'])
  })

  it('still announces the unlocked next stage for a reward-less stage (S7)', () => {
    const n = buildRewardNotice(getStage(7), 5)
    const stageItem = n.unlocks.find((u) => u.kind === 'stage')
    expect(stageItem?.title).toContain('ステージ8')
    // Reward-less, but a first clear still pays coins (and nothing else).
    expect(n.unlocks.map((u) => u.kind)).toEqual(['stage', 'coins'])
  })

  it('announces a lever becoming buyable on its (derived) canonical teaching stage', () => {
    // magneticField is required by a single stage, so its canonical teaching stage is
    // unambiguous and derived from requiredEditables (not hard-coded). Clearing that
    // stage announces the lever becomes buyable.
    const teach = canonicalTeachingStage('magneticField')
    expect(teach, 'magneticField must be taught by some stage').toBeDefined()
    const stage = getStage(teach!)
    const n = buildRewardNotice(stage, stage.observationLevel)
    expect(n.stageTitle).toBe(stage.title)
    expect(n.unlocks.some((u) => u.kind === 'editable')).toBe(true)
  })

  it('announces only the coin reward for the terminal stage with no other reward (S21)', () => {
    // No next stage, no observation rise, no levers — but a first clear still
    // pays coins, so the notice carries exactly that one item.
    expect(buildRewardNotice(getStage(21), 5).unlocks.map((u) => u.kind)).toEqual(['coins'])
  })
})
