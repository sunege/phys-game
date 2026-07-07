import { describe, expect, it } from 'vitest'
import { displayOrder, type StageData } from '@/stages'
import { orderForAppend, orderForInsertBefore, swapDisplayOrder } from './stageData'

// Minimal stage stand-ins: the helpers only read `id`/`requires`/`order`.
const mk = (id: number, requires?: number, order?: number) => ({ id, requires, order }) as StageData

/** Merge an order diff back into the full set (by id), return the new display ids. */
function orderAfter(all: StageData[], changes: StageData[]): number[] {
  const patched = new Map(changes.map((c) => [c.id, c]))
  return displayOrder(all.map((s) => patched.get(s.id) ?? s)).map((s) => s.id)
}

describe('swapDisplayOrder', () => {
  it('swaps two adjacent stages by `order`, leaving `requires` untouched', () => {
    // 1→2→3→4→5, displayed in that order (no explicit order yet).
    const chain = [mk(1), mk(2, 1), mk(3, 2), mk(4, 3), mk(5, 4)]
    const ordered = displayOrder(chain)
    expect(ordered.map((s) => s.id)).toEqual([1, 2, 3, 4, 5])

    const changes = swapDisplayOrder(ordered, 2) // swap display positions 2,3 = stages 3,4
    expect(changes.map((c) => c.id).sort((a, b) => a - b)).toEqual([3, 4]) // only 2 touched
    // requires must NOT change (gating is decoupled from display order).
    expect(changes.find((c) => c.id === 3)!.requires).toBe(2)
    expect(changes.find((c) => c.id === 4)!.requires).toBe(3)
    expect(orderAfter(chain, changes)).toEqual([1, 2, 4, 3, 5])
  })

  it('never rewrites any `requires`', () => {
    const chain = [mk(1), mk(2, 1), mk(3, 2)]
    const changes = swapDisplayOrder(displayOrder(chain), 0)
    for (const c of changes) {
      const original = chain.find((s) => s.id === c.id)!
      expect(c.requires ?? null).toBe(original.requires ?? null)
    }
  })

  it('is stable across repeated swaps (move a stage to the front, no drift)', () => {
    let chain = [mk(1), mk(2, 1), mk(3, 2), mk(4, 3)]
    const apply = (changes: StageData[]) => {
      const patched = new Map(changes.map((c) => [c.id, c]))
      chain = chain.map((s) => patched.get(s.id) ?? s)
    }
    apply(swapDisplayOrder(displayOrder(chain), 2))
    expect(displayOrder(chain).map((s) => s.id)).toEqual([1, 2, 4, 3])
    apply(swapDisplayOrder(displayOrder(chain), 1))
    expect(displayOrder(chain).map((s) => s.id)).toEqual([1, 4, 2, 3])
    apply(swapDisplayOrder(displayOrder(chain), 0))
    expect(displayOrder(chain).map((s) => s.id)).toEqual([4, 1, 2, 3])
  })

  it('swaps siblings that share the same prerequisite', () => {
    // 3 gates 4,5,6 (all requires=3) — no explicit order, so display = id order.
    let all = [mk(3), mk(4, 3), mk(5, 3), mk(6, 3)]
    expect(displayOrder(all).map((s) => s.id)).toEqual([3, 4, 5, 6])
    const changes = swapDisplayOrder(displayOrder(all), 1) // swap 4,5
    all = [...all.filter((s) => !changes.some((c) => c.id === s.id)), ...changes]
    expect(displayOrder(all).map((s) => s.id)).toEqual([3, 5, 4, 6])
  })

  it('still swaps when two siblings have a DUPLICATE order (the stuck-sibling bug)', () => {
    // 3 gates 25,26,28; 26 and 28 collide on order 5.5 (from inserting twice before
    // the same target). The old key-swap returned [] here → ↑/↓ did nothing.
    const all = [mk(3), mk(25, 3, 5), mk(26, 3, 5.5), mk(28, 3, 5.5), mk(4, 3, 8)]
    const D = displayOrder(all)
    expect(D.map((s) => s.id)).toEqual([3, 25, 26, 28, 4]) // tie broken by id
    const i = D.findIndex((s) => s.id === 26)
    const changes = swapDisplayOrder(D, i) // swap the two tied siblings 26,28
    expect(changes.length).toBeGreaterThan(0) // not a no-op anymore
    const patched = new Map(changes.map((c) => [c.id, c]))
    const after = all.map((s) => patched.get(s.id) ?? s)
    expect(displayOrder(after).map((s) => s.id)).toEqual([3, 25, 28, 26, 4])
  })

  it('returns no changes when the index has no neighbour', () => {
    const ordered = displayOrder([mk(1), mk(2, 1)])
    expect(swapDisplayOrder(ordered, 1)).toEqual([]) // last index, no i+1
  })
})

describe('order helpers', () => {
  it('orderForInsertBefore slots a new (branch) stage right before the target', () => {
    // Real insert keeps the new stage on the same gate as `before` (requires=1).
    const all = [mk(1), mk(2, 1), mk(3, 2)] // display [1,2,3]
    const before = all[1] // stage 2 (requires 1)
    const order = orderForInsertBefore(all, before)
    const withNew = displayOrder([...all, mk(99, before.requires, order)])
    expect(withNew.map((s) => s.id)).toEqual([1, 99, 2, 3])
  })

  it('orderForAppend puts a new stage last, even past a stage pinned by explicit order', () => {
    // Stage 3 is pinned far to the right with an explicit order.
    const all = [mk(1), mk(2, 1), mk(3, 2, 50)]
    // A new max-id root WITHOUT order lands by its chain index — before the pinned 3.
    expect(displayOrder([...all, mk(99)]).map((s) => s.id)).toEqual([1, 2, 99, 3])
    // orderForAppend pushes it past even the pinned stage.
    const order = orderForAppend(all)
    expect(displayOrder([...all, mk(99, undefined, order)]).map((s) => s.id)).toEqual([1, 2, 3, 99])
  })
})
