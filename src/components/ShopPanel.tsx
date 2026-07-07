import { useEffect, useState } from 'react'
import { Check, Coins, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PurchaseNotice } from '@/components/PurchaseNotice'
import { CAP_LEVER, leverPurchasable, UPGRADES, useProgress, type Upgrade } from '@/state/progress'

/**
 * Coin shop (progression Phase D). Spend coins earned from extra goals on two
 * kinds of products:
 *  - cap upgrades raise an editable parameter cap (e.g. gravity 2G → 3G), feeding
 *    EditorPanel's slider maxima.
 *  - tool unlocks grant an observation/experience tool (trajectory, strobe,
 *    ruler, timeline, playback speeds, …) — they start locked.
 * Both record ownership in `progress.upgrades`; a purchase takes effect at once
 * and pops a confirmation panel describing what was bought.
 *
 * Laid out as a **right side sheet** (controlled by the caller via open/onClose,
 * opened from the header's ショップ pill): the map/play screen stays visible and
 * scroll-positioned behind the backdrop, unlike the old full-width bottom drawer.
 */
export function ShopPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const coins = useProgress((s) => s.coins)
  const owned = useProgress((s) => s.upgrades)
  const editables = useProgress((s) => s.editables)
  const cleared = useProgress((s) => s.clearedStages)
  const buyUpgrade = useProgress((s) => s.buyUpgrade)
  // What was just purchased — drives the confirmation modal (cleared by つづける).
  const [bought, setBought] = useState<Upgrade | null>(null)

  // Escape closes the sheet (matching the status overlay).
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  // Hide tiers whose prerequisite isn't owned yet. For a same-parameter chain
  // (e.g. gravity 3G → 4G) only the next purchasable tier shows, so there's no
  // redundant "前提が必要" placeholder cluttering the shop — the next tier simply
  // appears once you buy the current one. Cap upgrades also stay hidden until
  // their parameter lever is unlocked (no point selling "gravity 3G" before
  // gravity is editable).
  const visible = UPGRADES.filter((u) => {
    if (u.requires && !owned.includes(u.requires)) return false
    if (u.cap && !editables.includes(CAP_LEVER[u.cap])) return false
    // Lever products stay hidden until a stage that teaches the lever is cleared
    // (derived from requiredEditables — you meet it free in its lesson first).
    if (u.editable && !leverPurchasable(u.editable, cleared)) return false
    return true
  })
  const levers = visible.filter((u) => u.editable)
  const caps = visible.filter((u) => u.cap)
  const tools = visible.filter((u) => u.feature)
  const objects = visible.filter((u) => u.object)

  const buy = (u: Upgrade) => {
    if (buyUpgrade(u.id)) setBought(u)
  }

  const Tile = (u: Upgrade) => {
    const isOwned = owned.includes(u.id)
    const affordable = coins >= u.cost
    return (
      <div key={u.id} className="flex flex-col gap-2 rounded-xl bg-muted/50 p-3">
        <div className="text-sm font-medium">{u.label}</div>
        <p className="flex-1 text-xs text-muted-foreground">{u.description}</p>
        <Button
          size="sm"
          variant={isOwned ? 'secondary' : 'default'}
          disabled={isOwned || !affordable}
          onClick={() => buy(u)}
        >
          {isOwned ? (
            <>
              <Check className="size-4" /> 購入済み
            </>
          ) : (
            <>
              <Coins className="size-4" /> {u.cost}
            </>
          )}
        </Button>
      </div>
    )
  }

  // Plain render helper (not a component — a component created during render
  // would remount its subtree every render).
  const renderSection = (title: string, items: Upgrade[], empty?: string) => (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-semibold text-muted-foreground">{title}</h3>
      {items.length ? (
        <div className="grid grid-cols-2 gap-2">{items.map(Tile)}</div>
      ) : (
        <p className="text-xs text-muted-foreground">{empty}</p>
      )}
    </section>
  )

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/30" onClick={onClose} />
      <aside className="sheet-in fixed inset-y-0 right-0 z-40 flex w-[30rem] max-w-[92vw] flex-col border-l bg-card shadow-xl">
        <header className="flex items-center justify-between gap-3 border-b px-5 py-3.5">
          <h2 className="text-base font-semibold">アップグレードショップ</h2>
          <span className="flex items-center gap-3">
            <span className="flex items-center gap-1.5 text-sm font-medium text-amber-600">
              <Coins className="size-4" /> {coins}
            </span>
            <Button size="sm" variant="ghost" title="閉じる" onClick={onClose}>
              <X className="size-4" />
            </Button>
          </span>
        </header>
        <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-5 py-4">
          {renderSection(
            '編集レバー（他のステージにも持ち込める）',
            levers,
            'まだありません（各レバーは、それを習うステージをクリアすると並びます）',
          )}
          {renderSection(
            '編集パラメータの上限',
            caps,
            'まだありません（対象パラメータを解放すると並びます）',
          )}
          {renderSection('観測・体験ツール', tools)}
          {renderSection('配置オブジェクト（サンドボックス）', objects)}
        </div>
      </aside>

      {bought && <PurchaseNotice upgrade={bought} onClose={() => setBought(null)} />}
    </>
  )
}
