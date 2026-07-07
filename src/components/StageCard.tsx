import { Check, Eye, Lock, Milestone, SlidersHorizontal, Star } from 'lucide-react'
import { stageRewardChips } from '@/state/reward-notice'
import type { StageDef } from '@/stages'

/**
 * One stage on the map grid. Display-only: the caller computes lock/clear state
 * and progress so this stays a pure presentation component.
 *
 * Three visual tiers keep the wall of 50+ cards readable at a glance:
 *  - locked  → "ghost": dashed outline, lock + name only (details are noise
 *    until it's reachable; the unlock condition sits in a small second line).
 *  - cleared → "compact": check + name + stars/best time. Done stages recede.
 *  - unlocked, not cleared → "full": number badge, theme, learning goal and the
 *    reward preview (`stageRewardChips`) — the cards you're choosing between.
 * `isNext` accents the first uncleared stage in display order (pairs with the
 * つづきから hero above the grid).
 */
export function StageCard({
  stage,
  number,
  requiresNumber,
  isMain,
  unlocked,
  done,
  isNext,
  doneCount,
  total,
  bestTime,
  onSelect,
}: {
  stage: StageDef
  /** Display number = position in the chain order (not the stable stage id). */
  number: number
  /** Display number of the prerequisite stage, for the locked message. */
  requiresNumber?: number
  /** True when this stage is a prerequisite for another (on the progression
   *  path) — coloured as メイン; false = a サブ side/bonus stage. */
  isMain: boolean
  unlocked: boolean
  done: boolean
  /** The first uncleared unlocked stage in display order (the hero's target). */
  isNext?: boolean
  doneCount: number
  total: number
  bestTime?: number
  onSelect: () => void
}) {
  // Ghost tier: locked stages show the bare minimum.
  if (!unlocked) {
    return (
      <div
        title={`Stage ${requiresNumber} をクリアで解放`}
        className="flex flex-col gap-1 rounded-xl border border-dashed border-border p-3 text-muted-foreground/80"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <Lock className="size-3.5 shrink-0" />
          <span className="truncate text-sm">{stage.theme}</span>
        </div>
        <span className="text-[11px] text-muted-foreground/60">
          Stage {requiresNumber} をクリアで解放
        </span>
      </div>
    )
  }

  // Compact tier: cleared stages recede to a slim replayable row.
  if (done) {
    return (
      <button
        type="button"
        onClick={onSelect}
        title={stage.objective}
        className="flex flex-col gap-1 rounded-xl border border-transparent bg-card/70 p-3 text-left transition hover:border-border hover:bg-card hover:shadow-sm"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <Check className="size-4 shrink-0 text-green-600" />
          <span className="truncate text-sm font-medium">{stage.theme}</span>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
          {total > 0 && (
            <span
              className={`flex items-center gap-0.5 ${doneCount >= total ? 'text-amber-500' : ''}`}
              title="エクストラ目標"
            >
              <Star className="size-3" /> {doneCount}/{total}
            </span>
          )}
          {bestTime != null && (
            <span className="tabular-nums" title="最速クリア記録">
              ⏱ {bestTime.toFixed(2)}s
            </span>
          )}
        </div>
      </button>
    )
  }

  // Full tier: the stages the player is actually choosing between.
  const chips = stageRewardChips(stage)
  return (
    <button
      type="button"
      onClick={onSelect}
      title={stage.objective}
      className={[
        'flex flex-col gap-2 rounded-xl border bg-card p-3 text-left transition hover:shadow-md',
        isNext ? 'border-primary/60 hover:bg-primary/5' : 'border-border hover:bg-primary/5',
      ].join(' ')}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full border-2 border-primary/70 text-sm font-semibold">
          {number}
        </span>
        <div className="flex min-w-0 items-center gap-1">
          {isNext && (
            <span className="shrink-0 rounded-full bg-primary px-2 py-0.5 text-[11px] font-medium text-primary-foreground">
              つぎはここ
            </span>
          )}
          {isMain && (
            <span
              title="進行ルート上のステージ（ほかのステージの前提）"
              className="flex shrink-0 items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-600"
            >
              <Milestone className="size-3" /> メイン
            </span>
          )}
          <span
            title={`観測レベル ${stage.observationLevel} のステージ`}
            className="flex shrink-0 items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-600"
          >
            <Eye className="size-3" /> Lv{stage.observationLevel}
          </span>
        </div>
      </div>

      <div className="min-w-0">
        <div className="truncate text-sm font-semibold">{stage.theme}</div>
        <p className="line-clamp-2 text-xs text-muted-foreground">{stage.learningGoal}</p>
      </div>

      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[11px] text-muted-foreground">クリアで:</span>
          {chips.map((c, i) => (
            <span
              key={i}
              className="flex items-center gap-0.5 rounded-md bg-muted/60 px-1.5 py-0.5 text-[11px] text-muted-foreground"
            >
              {c.kind === 'observation' ? (
                <Eye className="size-3 text-sky-500" />
              ) : (
                <SlidersHorizontal className="size-3 text-emerald-500" />
              )}
              {c.label}
            </span>
          ))}
        </div>
      )}

      {(total > 0 || bestTime != null) && (
        <div className="mt-auto flex items-center gap-3 pt-1 text-xs">
          {total > 0 && (
            <span className="flex items-center gap-0.5 font-medium text-amber-600" title="エクストラ目標">
              <Star className="size-3.5" /> {doneCount}/{total}
            </span>
          )}
          {bestTime != null && (
            <span className="tabular-nums text-muted-foreground" title="最速クリア記録">
              ⏱ {bestTime.toFixed(2)}s
            </span>
          )}
        </div>
      )}
    </button>
  )
}
