import { create } from 'zustand'
import { UPGRADES, useProgress, type Upgrade } from '@/state/progress'
import type { FeatureKey } from '@/state/features'

/**
 * In-place tool purchase (buying a locked tool right where it's shown, instead of
 * routing to the map shop). Clicking a locked tool chip / control calls
 * `buyTool`: if the player can afford it the upgrade is bought at once and a
 * success panel (the same PurchaseNotice the shop uses) is shown; otherwise a
 * short "not enough coins" toast is surfaced (no panel — nothing was bought).
 *
 * Kept as its own tiny store (not in useGame) so any control can fire a purchase
 * and a single layer mounted on the play screen renders the resulting notices.
 */
interface ToolShopState {
  /** The upgrade just bought in-place — drives the success modal. */
  purchased: Upgrade | null
  /** The last failed attempt (couldn't afford) — drives a transient toast.
   *  `at` is a fresh timestamp each attempt so the toast re-animates on repeat. */
  error: { label: string; need: number; have: number; at: number } | null
  /** Try to buy a locked tool on the spot. No-op if already owned. */
  buyTool: (feature: FeatureKey) => void
  /** Dismiss the success panel. */
  dismissPurchase: () => void
  /** Clear the failure toast. */
  clearError: () => void
}

export const useToolShop = create<ToolShopState>((set) => ({
  purchased: null,
  error: null,
  buyTool(feature) {
    const up = UPGRADES.find((u) => u.id === feature)
    if (!up) return
    const progress = useProgress.getState()
    if (progress.upgrades.includes(feature)) return // already owned — nothing to do
    // Affordability is checked up front so an unaffordable click shows only the
    // toast and never the panel (per the requested behaviour).
    if (progress.coins < up.cost || !progress.buyUpgrade(feature)) {
      set({ error: { label: up.label, need: up.cost, have: progress.coins, at: Date.now() } })
      return
    }
    set({ purchased: up, error: null })
  },
  dismissPurchase() {
    set({ purchased: null })
  },
  clearError() {
    set({ error: null })
  },
}))
