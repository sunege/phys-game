import { PartyPopper, Shapes, SlidersHorizontal, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Upgrade } from '@/state/progress'

/**
 * Purchase-confirmation modal. After a successful buy it explains what the
 * upgrade does; つづける (or a backdrop click) closes it. Mirrors RewardNotice's
 * celebratory styling for a consistent "you unlocked something" beat.
 *
 * Shared by the shop (ShopPanel) and the in-place tool purchase (clicking a
 * locked tool chip / control), so both show the identical confirmation panel.
 */
export function PurchaseNotice({ upgrade, onClose }: { upgrade: Upgrade; onClose: () => void }) {
  const kind = upgrade.object
    ? '配置オブジェクト'
    : upgrade.feature
      ? '観測・体験ツール'
      : '編集パラメータの上限'
  return (
    <div
      className="reward-fade fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="reward-pop w-full max-w-md overflow-hidden rounded-xl border bg-card shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 bg-gradient-to-r from-amber-500 to-orange-500 px-5 py-4 text-white">
          <PartyPopper className="size-7 shrink-0" />
          <div className="min-w-0">
            <div className="text-lg font-bold leading-tight">購入完了！</div>
            <div className="truncate text-sm text-white/90">{kind}</div>
          </div>
        </div>

        <div className="flex flex-col gap-3 px-5 py-4">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5">
              {upgrade.object ? (
                <Shapes className="size-4 shrink-0 text-sky-600" />
              ) : upgrade.feature ? (
                <Sparkles className="size-4 shrink-0 text-violet-600" />
              ) : (
                <SlidersHorizontal className="size-4 shrink-0 text-emerald-600" />
              )}
            </span>
            <div className="min-w-0">
              <div className="text-sm font-semibold">{upgrade.label}</div>
              <div className="text-xs text-muted-foreground">{upgrade.description}</div>
            </div>
          </div>
        </div>

        <div className="flex justify-end border-t bg-muted/30 px-5 py-3">
          <Button size="sm" onClick={onClose}>
            つづける
          </Button>
        </div>
      </div>
    </div>
  )
}
