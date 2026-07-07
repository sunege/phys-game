import { useEffect } from 'react'
import { Coins, Star } from 'lucide-react'
import { useGame } from '@/state/store'

/** How long the extra-goal celebration toast stays up (ms). */
const TOAST_MS = 3600

/**
 * Transient celebration when a run newly completes one or more extra goals (#3).
 * Reads `extraGoalFlash` (set in finalizeTrial) and auto-clears it after a short
 * window — which also ends the matching goals-panel highlight, so both effects
 * share one lifetime. Renders nothing when there is no fresh flash.
 */
export function ExtraGoalToast() {
  const flash = useGame((s) => s.extraGoalFlash)
  const clear = useGame((s) => s.clearExtraGoalFlash)
  const at = flash?.at

  useEffect(() => {
    if (at == null) return
    const t = setTimeout(clear, TOAST_MS)
    return () => clearTimeout(t)
  }, [at, clear])

  if (!flash) return null

  return (
    <div className="pointer-events-none absolute left-1/2 top-4 z-40 -translate-x-1/2">
      <div
        key={flash.at}
        className="toast-in flex flex-col gap-1 rounded-xl border border-amber-300 bg-amber-50/95 px-4 py-2.5 text-amber-800 shadow-xl"
      >
        <div className="flex items-center gap-1.5 text-sm font-bold">
          <Star className="size-4 fill-amber-400 text-amber-500" />
          エクストラ目標 達成！
        </div>
        {flash.goals.map((g) => (
          <div key={g.id} className="flex items-center gap-1.5 text-xs">
            <span className="font-medium">{g.label}</span>
            <span className="flex items-center gap-0.5 text-amber-600">
              <Coins className="size-3" />+{g.coins}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
