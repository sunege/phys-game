import { Coins, Eye, Flag, PartyPopper, SlidersHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useGame } from '@/state/store'
import type { UnlockItem } from '@/state/reward-notice'

/** Icon per unlock kind, matching reward-notice's UnlockItem.kind. */
function UnlockIcon({ kind }: { kind: UnlockItem['kind'] }) {
  const cls = 'size-4 shrink-0'
  if (kind === 'stage') return <Flag className={`${cls} text-sky-600`} />
  if (kind === 'observation') return <Eye className={`${cls} text-violet-600`} />
  if (kind === 'coins') return <Coins className={`${cls} text-amber-500`} />
  return <SlidersHorizontal className={`${cls} text-emerald-600`} />
}

/**
 * First-clear celebration modal (#2). The store pauses the run and sets
 * `pendingReward` the first time a progression stage is cleared, so the player
 * can read what they unlocked before the motion continues. Pressing つづける (or
 * clicking the backdrop) dismisses the notice and resumes the motion that was
 * paused for it. Renders nothing when there is no pending notice.
 */
export function RewardNotice() {
  const notice = useGame((s) => s.pendingReward)
  const dismiss = useGame((s) => s.dismissReward)
  if (!notice) return null

  return (
    <div
      className="reward-fade absolute inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      onClick={dismiss}
    >
      <div
        className="reward-pop w-full max-w-md overflow-hidden rounded-xl border bg-card shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 bg-gradient-to-r from-emerald-500 to-teal-500 px-5 py-4 text-white">
          <PartyPopper className="size-7 shrink-0" />
          <div className="min-w-0">
            <div className="text-lg font-bold leading-tight">ステージクリア！</div>
            <div className="truncate text-sm text-white/90">{notice.stageTitle}</div>
          </div>
        </div>

        <div className="flex flex-col gap-3 px-5 py-4">
          <p className="text-sm font-medium text-muted-foreground">新しく解放された能力</p>
          <ul className="flex flex-col gap-2.5">
            {notice.unlocks.map((u, i) => (
              <li key={i} className="flex items-start gap-2.5">
                <span className="mt-0.5">
                  <UnlockIcon kind={u.kind} />
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-semibold">{u.title}</div>
                  <div className="text-xs text-muted-foreground">{u.detail}</div>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex justify-end border-t bg-muted/30 px-5 py-3">
          <Button size="sm" onClick={dismiss}>
            つづける
          </Button>
        </div>
      </div>
    </div>
  )
}
