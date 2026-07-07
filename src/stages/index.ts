import { defineStage, validateStageData, type StageData } from './schema'
import type { StageDef } from './types'

export * from './types'
export * from './schema'
export * from './share'

/**
 * Stages are authored as data in `./data/*.json` and registered automatically:
 * dropping a valid JSON file adds a stage (no code change). Files are loaded
 * eagerly, validated, converted to runtime `StageDef`s, and ordered by id.
 */
const modules = import.meta.glob('./data/*.json', { eager: true }) as Record<
  string,
  { default: unknown }
>

// Validate each file once, keeping both the runtime def and the raw authoring
// data (the latter lets the sandbox editor seed an editable document).
const registry = Object.entries(modules)
  .map(([path, mod]) => {
    try {
      const data = validateStageData(mod.default)
      return { data, def: defineStage(data) }
    } catch (err) {
      throw new Error(`Invalid stage ${path}: ${(err as Error).message}`, { cause: err })
    }
  })
  .sort((a, b) => a.def.id - b.def.id)

export const STAGES: StageDef[] = registry.map((r) => r.def)

const STAGE_DATA = new Map<number, StageData>(registry.map((r) => [r.data.id, r.data]))

export function getStage(id: number): StageDef {
  return STAGES.find((s) => s.id === id) ?? STAGES[0]
}

/**
 * Order stages by the `requires` chain instead of numeric id, so authoring can
 * append new stages with stable ids (never renaming files) and thread them
 * anywhere by editing `requires`. Roots (`requires == null` / dangling) come
 * first; each stage is immediately followed by the stages that require it
 * (siblings/branches visited in id order for determinism). Any stage not reached
 * from a root (cycle/orphan) is appended in id order so it never disappears.
 */
export function chainOrder<T extends { id: number; requires?: number }>(stages: T[]): T[] {
  const byId = new Map(stages.map((s) => [s.id, s]))
  const children = new Map<number | null, T[]>()
  for (const s of stages) {
    const parent = s.requires != null && byId.has(s.requires) ? s.requires : null
    const arr = children.get(parent) ?? []
    arr.push(s)
    children.set(parent, arr)
  }
  for (const arr of children.values()) arr.sort((a, b) => a.id - b.id)

  const ordered: T[] = []
  const seen = new Set<number>()
  const visit = (parent: number | null) => {
    for (const s of children.get(parent) ?? []) {
      if (seen.has(s.id)) continue
      seen.add(s.id)
      ordered.push(s)
      visit(s.id)
    }
  }
  visit(null)
  for (const s of [...stages].sort((a, b) => a.id - b.id)) {
    if (!seen.has(s.id)) ordered.push(s)
  }
  return ordered
}

/**
 * Map / selector display order, decoupled from the `requires` gating chain. An
 * explicit `order` (smaller = earlier) overrides; a stage without one falls back
 * to its `chainOrder` position. With no `order` anywhere this is *identical* to
 * `chainOrder` (back-compat for existing data). Decoupling lets one stage gate
 * several (a branch all sharing the same `requires`) while still laying them out
 * in any sequence, and lets a root (`requires == null`) sit mid-list instead of
 * being hoisted to the front by `chainOrder`. Ties break on `chainOrder` index so
 * the result stays a stable total order.
 */
export function displayOrder<T extends { id: number; requires?: number; order?: number }>(
  stages: T[],
): T[] {
  const baseIndex = new Map(chainOrder(stages).map((s, i) => [s.id, i]))
  const key = (s: T) => s.order ?? baseIndex.get(s.id)!
  return [...stages].sort((a, b) => key(a) - key(b) || baseIndex.get(a.id)! - baseIndex.get(b.id)!)
}

/**
 * Display numbers for stages: their 1-based position in `displayOrder`. Stage ids
 * are stable identifiers (files never get renamed, gaps are fine), so they don't
 * track the play order — the map / selector show this ordinal instead. Returns a
 * map from stage id to its position so callers can also look up a prerequisite's
 * number for "Stage N をクリアで解放" messages.
 */
export function stageOrdinals(
  stages: { id: number; requires?: number; order?: number }[] = STAGES,
): Map<number, number> {
  const m = new Map<number, number>()
  displayOrder(stages).forEach((s, i) => m.set(s.id, i + 1))
  return m
}

/**
 * Classify stages into "main" (メイン) — those that gate progression — versus
 * "sub" (サブ) side stages. A stage is *main* when at least one other (existing)
 * stage lists it as its `requires` prerequisite: clearing it lies on the path that
 * unlocks further stages. A stage nothing requires is a *sub* leaf (a side / bonus
 * stage). Returns the set of main stage ids so the map and editor can colour the
 * two kinds distinctly at a glance. Dangling `requires` (pointing at a missing
 * stage) are ignored, mirroring `chainOrder`'s root fallback.
 */
export function mainStageIds<T extends { id: number; requires?: number }>(
  stages: T[],
): Set<number> {
  const exists = new Set(stages.map((s) => s.id))
  const main = new Set<number>()
  for (const s of stages) {
    if (s.requires != null && exists.has(s.requires)) main.add(s.requires)
  }
  return main
}

/**
 * Raw authoring data for a stage, used to seed the sandbox editor's document.
 * Returns a deep clone so callers can mutate freely without touching the
 * registry. Falls back to the first stage (mirrors `getStage`).
 */
export function getStageData(id: number): StageData {
  const data = STAGE_DATA.get(id) ?? registry[0].data
  return structuredClone(data)
}

/** A sensible starting stage (one floor + goal + ball) so a fresh sandbox /
 *  editor session never opens on a blank canvas. Returns plain authoring data. */
export function emptyStage(): StageData {
  return {
    id: 1,
    title: '新しいステージ',
    theme: '',
    learningGoal: '',
    objective: 'ボールをゴールへ導こう',
    observationLevel: 1,
    lockedEditable: [],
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
