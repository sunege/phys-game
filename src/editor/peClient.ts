import type { StageData } from '@/stages'

/**
 * Thin fetch wrapper over the `/__pe__/*` dev-server bridge
 * (`scripts/vite-plugin-pe.ts`), which spawns the local `tools/pe` Python CLI.
 * Available only under `npm run editor` / `npm run dev` (dev server). All physics
 * and validation happen in `pe` → the TS bridge; this is transport only.
 */

export interface Upgrade {
  id: string
  label: string
  description?: string
  cost: number
  /** Cap upgrade: which cap it raises and to what value. */
  cap?: string
  value?: number
  /** Feature unlock: the observation/experience tool id it grants (no cap). */
  feature?: string
  requires?: string
}

export interface ProgressionConfig {
  initialEditables: string[]
  initialCaps: Record<string, number>
  fixedBounds: Record<string, number>
  /** Coins paid on first clear when a stage's reward doesn't set its own amount. */
  defaultClearCoins: number
  upgrades: Upgrade[]
}

export interface Health {
  ok: boolean
  rich?: boolean
  viteNode?: boolean
  hint?: string
}

export interface SaveResult {
  ok: boolean
  id?: number
  title?: string
  path?: string
  overwrote?: boolean
  stage?: string
  errors?: string[]
  hint?: string
}

export interface ConfigResult {
  ok: boolean
  errors?: string[]
  hint?: string
}

export interface DeleteResult {
  ok: boolean
  id?: number
  title?: string
  path?: string
  /** Stages whose `requires` was re-pointed to the deleted stage's prerequisite. */
  repointed?: number[]
  /** The prerequisite the successors were re-pointed at (null = they became roots). */
  requires?: number | null
  errors?: string[]
  hint?: string
}

export interface SolveResult {
  ok: boolean
  id?: number
  report?: {
    combos: number
    truncated: boolean
    targets: { id: string; label: string; solved: boolean; count: number }[]
  }
  errors?: string[]
}

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url)
  return (await r.json()) as T
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return (await r.json()) as T
}

export const pe = {
  health: () => getJson<Health>('/__pe__/health'),
  save: (data: StageData) => postJson<SaveResult>('/__pe__/save', { data }),
  delete: (id: number) => postJson<DeleteResult>('/__pe__/delete', { id }),
  solve: (data: StageData) => postJson<SolveResult>('/__pe__/solve', { data }),
  getConfig: () => getJson<ProgressionConfig>('/__pe__/config'),
  setConfig: (config: ProgressionConfig) => postJson<ConfigResult>('/__pe__/config', { config }),
  dashboardUrl: () => '/__pe__/dashboard.html',
}
