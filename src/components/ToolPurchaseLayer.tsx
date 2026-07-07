import { useEffect } from 'react'
import { Coins } from 'lucide-react'
import { PurchaseNotice } from '@/components/PurchaseNotice'
import { useToolShop } from '@/state/toolShop'

/**
 * Renders the outcome of an in-place tool purchase: the shop-style success panel
 * after a buy, or a transient "not enough coins" toast when the player can't
 * afford it. Mounted once on the play screen so any locked tool (canvas chips,
 * playback controls, timeline) can trigger it. Sits above the immersive layer
 * (z-50) like the other celebration overlays.
 */
export function ToolPurchaseLayer() {
  const purchased = useToolShop((s) => s.purchased)
  const error = useToolShop((s) => s.error)
  const dismissPurchase = useToolShop((s) => s.dismissPurchase)
  const clearError = useToolShop((s) => s.clearError)

  // Auto-dismiss the failure toast after a short while (re-armed per attempt).
  useEffect(() => {
    if (!error) return
    const id = setTimeout(clearError, 2600)
    return () => clearTimeout(id)
  }, [error, clearError])

  return (
    <>
      {purchased && <PurchaseNotice upgrade={purchased} onClose={dismissPurchase} />}
      {error && (
        <div
          key={error.at}
          className="toast-in pointer-events-none fixed inset-x-0 top-4 z-50 flex justify-center px-4"
          role="status"
        >
          <div className="flex items-center gap-2 rounded-full border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-medium text-amber-700 shadow-lg">
            <Coins className="size-4 shrink-0" />
            コインが足りません（必要 {error.need} / 所持 {error.have}）
          </div>
        </div>
      )}
    </>
  )
}
