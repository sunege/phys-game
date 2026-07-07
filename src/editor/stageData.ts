import { chainOrder, displayOrder, type StageData } from '@/stages'

/**
 * Raw on-disk `StageData` for the editor's stage grid and "open existing stage to
 * edit" flow. `import.meta.glob` with `eager` resolves every JSON at load; when a
 * file is written (via `pe save`) Vite hot-reloads, so the grid stays in sync with
 * what the game registers. Mirrors `src/stages/index.ts`'s glob but yields the raw
 * documents (not the built `StageDef`), which is what the editor edits.
 */
const modules = import.meta.glob<{ default: StageData }>('../stages/data/*.json', { eager: true })

export function loadStageDatas(): StageData[] {
  // Same `displayOrder` as the player's map (explicit `order`, else `requires`
  // chain), so the grid reflects play order rather than file-id order (ids are
  // stable identifiers, not positions).
  const datas = Object.values(modules).map((m) => m.default)
  return displayOrder(datas.map((d) => ({ ...d, id: d.id ?? 0 })))
}

/**
 * Swap the two adjacent stages at display positions `i` and `i+1` (in a
 * `displayOrder`-ed list) by rewriting their `order` keys — *not* `requires`.
 * Returns the (2) stages whose `order` changed so callers persist a minimal diff.
 *
 * Display order is decoupled from gating now: reordering only moves where a stage
 * shows on the map, never what unlocks it. We swap the two stages' *effective*
 * keys (explicit `order`, else `chainOrder` index — the same fallback
 * `displayOrder` uses), so the swap is correct even after explicit orders have
 * shuffled things relative to the raw chain. `requires` is left untouched.
 */
export function swapDisplayOrder(all: StageData[], i: number): StageData[] {
  const D = displayOrder(all)
  const A = D[i]
  const B = D[i + 1]
  if (!A || !B) return []
  const baseIndex = new Map(chainOrder(all).map((s, idx) => [s.id, idx]))
  const key = (s: StageData) => s.order ?? baseIndex.get(s.id)!
  const keys = D.map(key)
  // Target sequence: …, D[i-1], B, A, D[i+2], …  Pick two *distinct* values
  // strictly inside the gap between the outer neighbours' keys. By the sort
  // invariant no other stage's key lies in (lo, hi), so the new values can't
  // collide — and crucially this works even when A and B currently share a key
  // (duplicate / fallback `order`), which the naïve key-swap could not.
  const lo = i - 1 >= 0 ? keys[i - 1] : keys[i] - 1
  const hi = i + 2 < D.length ? keys[i + 2] : keys[i + 1] + 1
  if (lo < hi) {
    const span = hi - lo
    return [
      { ...B, order: lo + span / 3 },
      { ...A, order: lo + (2 * span) / 3 },
    ]
  }
  // No gap (a tie block of ≥4 straddling the swap): renormalise the whole list to
  // dense integers in the swapped sequence, saving only the stages that change.
  const seq = [...D]
  ;[seq[i], seq[i + 1]] = [seq[i + 1], seq[i]]
  const out: StageData[] = []
  seq.forEach((s, idx) => {
    if (s.order !== idx) out.push({ ...s, order: idx })
  })
  return out
}

/** `order` for a new stage placed immediately *before* `before` in the display
 *  sequence: the midpoint between `before` and its display predecessor, so it
 *  slots in without disturbing other stages — and repeated inserts before the
 *  same target nest rather than collide on one value. */
export function orderForInsertBefore(all: StageData[], before: StageData): number {
  const D = displayOrder(all)
  const baseIndex = new Map(chainOrder(all).map((s, idx) => [s.id, idx]))
  const key = (s: StageData) => s.order ?? baseIndex.get(s.id)!
  const idx = D.findIndex((s) => s.id === before.id)
  const beforeKey = idx >= 0 ? key(D[idx]) : 0
  const prevKey = idx - 1 >= 0 ? key(D[idx - 1]) : beforeKey - 1
  return prevKey < beforeKey ? (prevKey + beforeKey) / 2 : beforeKey - 0.5
}

/** `order` for a new stage appended to the *end* of the display sequence. Used
 *  for a fresh root so it isn't hoisted to the front by `chainOrder`. Exceeds
 *  both every stage's *post-insertion* chain index (≤ all.length, since adding a
 *  root bumps each baseIndex by one) and any explicit `order` already in use, so
 *  the new stage sorts strictly last with no tie. */
export function orderForAppend(all: StageData[]): number {
  if (all.length === 0) return 0
  const maxOrder = Math.max(0, ...all.map((s) => s.order ?? 0))
  return Math.max(all.length, maxOrder) + 1
}
