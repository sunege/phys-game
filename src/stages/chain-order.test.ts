import { describe, expect, it } from 'vitest'
import { chainOrder, displayOrder, STAGES } from './index'

type Node = { id: number; requires?: number; order?: number }
const ids = (ns: Node[]) => chainOrder(ns).map((n) => n.id)
const disp = (ns: Node[]) => displayOrder(ns).map((n) => n.id)

describe('chainOrder', () => {
  it('follows the requires chain regardless of id values', () => {
    // ids deliberately scrambled; chain is 3 -> 1 -> 2
    const nodes: Node[] = [
      { id: 1, requires: 3 },
      { id: 2, requires: 1 },
      { id: 3 },
    ]
    expect(ids(nodes)).toEqual([3, 1, 2])
  })

  it('places a mid-chain insert by requires, not by id (no renumber needed)', () => {
    // Existing linear chain 1->2->3, then insert id=99 between 1 and 2:
    // 99 requires 1, and 2 is re-pointed to require 99.
    const nodes: Node[] = [
      { id: 1 },
      { id: 2, requires: 99 },
      { id: 3, requires: 2 },
      { id: 99, requires: 1 },
    ]
    expect(ids(nodes)).toEqual([1, 99, 2, 3])
  })

  it('orders sibling branches by id and keeps each subtree contiguous', () => {
    // 1 has two children (2, 5); 2 -> 3, 5 -> 4
    const nodes: Node[] = [
      { id: 1 },
      { id: 5, requires: 1 },
      { id: 2, requires: 1 },
      { id: 4, requires: 5 },
      { id: 3, requires: 2 },
    ]
    expect(ids(nodes)).toEqual([1, 2, 3, 5, 4])
  })

  it('appends orphans / dangling-requires nodes in id order without dropping them', () => {
    const nodes: Node[] = [
      { id: 2, requires: 1 },
      { id: 1 },
      { id: 7, requires: 42 }, // dangling: no stage 42
      { id: 5, requires: 6 }, // cycle 5<->6
      { id: 6, requires: 5 },
    ]
    const out = ids(nodes)
    expect(out.slice(0, 2)).toEqual([1, 2])
    expect(out).toHaveLength(5)
    expect(new Set(out)).toEqual(new Set([1, 2, 5, 6, 7]))
  })

  it('is a stable permutation of the real STAGES (no loss/dup)', () => {
    const out = chainOrder(STAGES)
    expect(out).toHaveLength(STAGES.length)
    expect(new Set(out.map((s) => s.id))).toEqual(new Set(STAGES.map((s) => s.id)))
    // Every stage with a known prerequisite appears after that prerequisite.
    const pos = new Map(out.map((s, i) => [s.id, i]))
    for (const s of out) {
      if (s.requires != null && pos.has(s.requires)) {
        expect(pos.get(s.id)!).toBeGreaterThan(pos.get(s.requires)!)
      }
    }
  })
})

describe('displayOrder', () => {
  it('equals chainOrder when no stage has an explicit `order` (back-compat)', () => {
    const nodes: Node[] = [
      { id: 1, requires: 3 },
      { id: 2, requires: 1 },
      { id: 3 },
    ]
    expect(disp(nodes)).toEqual(ids(nodes))
  })

  it('lets explicit `order` override the chain position', () => {
    // Chain is 1→2→3 (chainOrder [1,2,3]); pin 3 to the front via order.
    const nodes: Node[] = [{ id: 1 }, { id: 2, requires: 1 }, { id: 3, requires: 2, order: -1 }]
    expect(disp(nodes)).toEqual([3, 1, 2])
  })

  it('keeps a branch (one prereq, many children) but lays it out by `order`', () => {
    // 3 gates 4, 5, 6 — display them 6, 4, 5 via order (gating unchanged).
    const nodes: Node[] = [
      { id: 3 },
      { id: 4, requires: 3, order: 2 },
      { id: 5, requires: 3, order: 3 },
      { id: 6, requires: 3, order: 1 },
    ]
    expect(disp(nodes)).toEqual([3, 6, 4, 5])
  })

  it('places a root mid-list when given an `order`', () => {
    // 9→10→11 chain plus a low-id standalone root 1: chainOrder sorts roots by id,
    // so 1 leads; an explicit order parks it in the middle instead.
    const chain: Node[] = [{ id: 9 }, { id: 10, requires: 9 }, { id: 11, requires: 10 }]
    expect(disp([...chain, { id: 1 }])).toEqual([1, 9, 10, 11]) // small-id root sorts first
    expect(disp([...chain, { id: 1, order: 2.5 }])).toEqual([9, 10, 1, 11]) // order parks it mid-list
  })

  it('is a stable permutation of the real STAGES', () => {
    const out = displayOrder(STAGES)
    expect(out).toHaveLength(STAGES.length)
    expect(new Set(out.map((s) => s.id))).toEqual(new Set(STAGES.map((s) => s.id)))
  })
})
