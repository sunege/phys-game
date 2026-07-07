import { Coins, Lock } from 'lucide-react'
import type { ReactNode } from 'react'
import { featureCost, type FeatureKey } from '@/state/features'
import { useToolShop } from '@/state/toolShop'

/**
 * Placeholder shown in place of a tool's toggle when the player hasn't bought it
 * yet (tools are coin-shop products). Greyed out with a 🔒 and the price so the
 * tool stays discoverable; clicking buys it on the spot (or, if the player can't
 * afford it, surfaces a "not enough coins" toast).
 */
export function LockedToolChip({
  feature,
  label,
  icon,
}: {
  feature: FeatureKey
  label: string
  icon?: ReactNode
}) {
  const buyTool = useToolShop((s) => s.buyTool)
  return (
    <button
      type="button"
      onClick={() => buyTool(feature)}
      title={`クリックで購入（${featureCost(feature)} コイン）`}
      className="flex items-center gap-1 rounded-md border border-dashed bg-card/60 px-2 py-1 text-xs text-muted-foreground/70 shadow-sm transition hover:border-amber-400 hover:text-amber-600"
    >
      <Lock className="size-3" />
      {icon}
      {label}
      <span className="flex items-center gap-0.5 text-amber-600">
        <Coins className="size-3" />
        {featureCost(feature)}
      </span>
    </button>
  )
}
