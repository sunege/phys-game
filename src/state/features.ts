import { UPGRADES, useProgress } from './progress'

/**
 * Observation/experience tools fall in two buckets. Most are coin-shop products:
 * such a feature is "owned" exactly when its upgrade id is in `progress.upgrades`
 * (the same array that records cap upgrades — feature unlocks just carry no cap).
 * A handful (see `FREE_TOOLS`) are free from the start — always unlocked for every
 * player and save without a purchase, and not listed in the shop at all. Ownership
 * is player-wide, including the sandbox: the sandbox mirrors the player's earned
 * progression (no god-mode), so a paid tool is available there exactly when bought.
 *
 * Gating has two layers: the toolbar chips swap to a locked 🔒+price chip (so a paid
 * tool is discoverable and a click routes to the shop), and the render loop /
 * gesture handlers also check ownership so a default-on flag (e.g. the trajectory
 * trail) can't draw before it's available.
 */
export type FeatureKey =
  | 'tool-trajectory'
  | 'tool-strobe'
  | 'tool-ruler'
  | 'tool-protractor'
  | 'tool-timeline'
  | 'tool-reference'
  | 'tool-inspect'
  | 'tool-step'
  | 'speed-0_25'
  | 'speed-0_5'
  | 'speed-2'
  | 'speed-4'

/** Tools that are free from the start: observation/measurement aids that every
 *  player should be able to use immediately, so they are not shop products. They
 *  are always unlocked — independent of `progress.upgrades` — on every save. The
 *  rest of the catalog (playback speeds, sandbox objects, caps) is still earned
 *  with coins. */
const FREE_TOOLS = new Set<FeatureKey>([
  'tool-trajectory', // 軌跡
  'tool-strobe', // ストロボ
  'tool-ruler', // ものさし
  'tool-protractor', // 分度器
  'tool-reference', // 基準系
  'tool-step', // コマ送り
  'tool-timeline', // タイムライン
  'tool-inspect', // 状態パネル（右クリックで状態確認）
])

/** The feature gating a given playback multiplier (1× is always free). */
export function speedFeature(mult: number): FeatureKey | null {
  switch (mult) {
    case 0.25:
      return 'speed-0_25'
    case 0.5:
      return 'speed-0_5'
    case 2:
      return 'speed-2'
    case 4:
      return 'speed-4'
    default:
      return null
  }
}

/** Coin price of a feature (from the shop catalog); 0 if not found. */
export function featureCost(id: FeatureKey): number {
  return UPGRADES.find((u) => u.id === id)?.cost ?? 0
}

/** Imperative ownership check. For the render loop and gesture handlers, which
 *  read store state outside React. Free tools are always unlocked. */
export function isToolUnlocked(id: FeatureKey): boolean {
  return FREE_TOOLS.has(id) || useProgress.getState().upgrades.includes(id)
}

/** Reactive ownership check for components (re-renders on purchase). Free tools
 *  are always unlocked. */
export function useToolUnlocked(id: FeatureKey): boolean {
  return useProgress((s) => FREE_TOOLS.has(id) || s.upgrades.includes(id))
}
