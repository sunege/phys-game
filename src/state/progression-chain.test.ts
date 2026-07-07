import { describe, expect, it } from 'vitest'
import { STAGES, type EditableKey, type StageDef } from '@/stages'
import { INITIAL_PROGRESS, resolveEditable, teachingStagesFor, UPGRADES } from './progress'

/**
 * Structural invariants over the *whole* progression chain (unlock graph + the
 * lever economy), computed from the stage data + shop config rather than
 * hard-coded. Looping over STAGES/UPGRADES means reordering stages or moving a
 * reward in the editor does NOT require editing these — they recompute. A red test
 * is a genuine break: an unreachable stage, a required lever that isn't free, a
 * shop lever with no teaching anchor (e.g. restitution before it was anchored), or
 * a per-object lever that slipped into the purchase economy.
 *
 * Lever model (docs/expansion/08, three categories):
 *  - ① always-applicable (購入): bought in the shop; free in its teaching stage via
 *    `requiredEditables`. The stage a lever unlocks the purchase at is *derived* from
 *    `requiredEditables` (not stored on the product), so editing stage data moves it.
 *  - ② per-object (デフォルト編集可): in `initialEditables`, never sold (gated by the
 *    object's presence + `lockedEditable`).
 *  - ③ gravity: also a ① shop product; its teaching stage is wherever a stage requires
 *    gravity (the author places that). 0/OFF stays reserved for the god-tool track.
 */

/** Every editable lever key, derived from resolveEditable's shape so it tracks the
 *  engine without a second hand-maintained list (EditableKey = keyof Editable). */
const LEVER_KEYS = Object.keys(resolveEditable(STAGES[0], INITIAL_PROGRESS)) as EditableKey[]

/** Levers owned from the start (initialPosition + the ② per-object levers). */
const BASE = new Set<EditableKey>(INITIAL_PROGRESS.editables)
/** ① levers sold in the shop. The unlock stage is derived from the live stage data
 *  (`teachingStagesFor`), not stored on the product. */
const PRODUCT_LEVERS = new Set<EditableKey>(
  UPGRADES.filter((u) => u.editable).map((u) => u.editable!),
)
/** ② per-object levers — only meaningful when their object exists, so they are not
 *  gated/sold (default-editable). Kept as the design contract for the checks below. */
const PER_OBJECT: EditableKey[] = ['springK', 'ropeLength', 'slopeAngle', 'fieldZone']

/** Stages in a valid unlock order (topological by `requires`). Returns a partial
 *  order if the graph is broken (cycle / dangling prerequisite). */
function unlockOrder(stages: StageDef[]): StageDef[] {
  const cleared = new Set<number>()
  const order: StageDef[] = []
  let advanced = true
  while (order.length < stages.length && advanced) {
    advanced = false
    for (const s of stages) {
      if (cleared.has(s.id)) continue
      if (s.requires == null || cleared.has(s.requires)) {
        order.push(s)
        cleared.add(s.id)
        advanced = true
      }
    }
  }
  return order
}

describe('progression chain — structure', () => {
  it('every stage has a unique id', () => {
    const ids = STAGES.map((s) => s.id)
    expect(ids.length).toBeGreaterThan(0)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('every `requires` points to an existing stage', () => {
    const ids = new Set(STAGES.map((s) => s.id))
    for (const s of STAGES) {
      if (s.requires != null) {
        expect(ids.has(s.requires), `stage ${s.id} requires missing stage ${s.requires}`).toBe(true)
      }
    }
  })

  it('the unlock graph is acyclic and every stage is reachable from a root', () => {
    const order = unlockOrder(STAGES)
    const reachable = new Set(order.map((s) => s.id))
    const unreachable = STAGES.filter((s) => !reachable.has(s.id)).map((s) => s.id)
    expect(unreachable, `unreachable (cycle or dangling requires): [${unreachable}]`).toEqual([])
    expect(order.length).toBe(STAGES.length)
  })

  it('reward observation levels are within 1–5 and the chain reaches level 5', () => {
    let top: number = INITIAL_PROGRESS.observationLevel
    for (const s of STAGES) {
      const lv = s.reward?.observationLevel
      if (lv != null) {
        expect(lv, `stage ${s.id} reward observation`).toBeGreaterThanOrEqual(1)
        expect(lv, `stage ${s.id} reward observation`).toBeLessThanOrEqual(5)
        top = Math.max(top, lv)
      }
    }
    expect(top).toBe(5) // the full curriculum reaches the top observation level
  })
})

describe('progression chain — lever economy', () => {
  it('every required lever is free on its stage with only the base abilities (main goal always solvable)', () => {
    // resolveEditable with the *initial* progress = "owns nothing bought". A
    // requiredEditables lever must still resolve editable (the requiredFree pass),
    // so the main goal is solvable no matter what the player has purchased.
    for (const stage of STAGES) {
      const e = resolveEditable(stage, INITIAL_PROGRESS)
      for (const k of stage.requiredEditables ?? []) {
        expect(
          e[k],
          `stage ${stage.id} needs to edit "${k}" to clear, but it isn't free there`,
        ).toBe(true)
      }
    }
  })

  it('no stage both requires and locks the same lever', () => {
    for (const stage of STAGES) {
      const locked = new Set(stage.lockedEditable ?? [])
      for (const k of stage.requiredEditables ?? []) {
        expect(locked.has(k), `stage ${stage.id} both requires and locks "${k}"`).toBe(false)
      }
    }
  })

  it('base and shop-sold lever sets are disjoint (a lever is default OR purchasable, never both)', () => {
    for (const k of PRODUCT_LEVERS) {
      expect(BASE.has(k), `lever "${k}" is both a base ability and a shop product`).toBe(false)
    }
  })

  it('every lever is reachable: a base ability or a shop product', () => {
    for (const k of LEVER_KEYS) {
      const reachable = BASE.has(k) || PRODUCT_LEVERS.has(k)
      expect(reachable, `lever "${k}" is neither default nor sold in the shop`).toBe(true)
    }
  })

  it('every shop lever has at least one teaching stage that requires it (anchor exists)', () => {
    // The check that flags a ① lever with no `requiredEditables` anchor (the
    // restitution gap before S12 was given the anchor, or gravity if its required
    // stage were ever removed): some stage must require the lever, since that is what
    // its purchase unlock is derived from.
    for (const lever of PRODUCT_LEVERS) {
      expect(
        teachingStagesFor(lever).length,
        `shop lever "${lever}" is taught by no stage (no requiredEditables anchor) — it could never be bought`,
      ).toBeGreaterThan(0)
    }
  })

  it('per-object levers are default-editable and never sold (the object is the gate)', () => {
    for (const k of PER_OBJECT) {
      expect(BASE.has(k), `per-object lever "${k}" must be in initialEditables (default-editable)`).toBe(true)
      expect(PRODUCT_LEVERS.has(k), `per-object lever "${k}" must not be a shop product`).toBe(false)
    }
  })
})
