import { useEffect, useRef } from 'react'
import { Check, Lock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { STAGES, displayOrder, stageOrdinals } from '@/stages'
import { useGame } from '@/state/store'
import { useProgress } from '@/state/progress'

export function StageSelector() {
  const currentId = useGame((s) => s.stage.id)
  const loadStage = useGame((s) => s.loadStage)
  const clearedStages = useProgress((s) => s.clearedStages)
  const activeRef = useRef<HTMLButtonElement>(null)

  // Keep the active stage visible: the strip scrolls horizontally, so a
  // high-numbered current stage would otherwise sit off the scrolled edge.
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [currentId])

  // A stage is selectable once reached (its prerequisite cleared). Sandbox uses
  // the same rule now — it mirrors progression rather than unlocking everything.
  const unlocked = (requires?: number) =>
    requires == null || clearedStages.includes(requires)

  // Show the chain position, not the stable stage id (see stageOrdinals).
  const ordinals = stageOrdinals(STAGES)

  return (
    // Horizontally scrollable strip: the stage list grows over time, so it must
    // never force the header (and the whole page) wider than the viewport.
    // `min-w-0` lets this flex item shrink; `overflow-x-auto` scrolls instead.
    <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto py-0.5 [scrollbar-width:thin]">
      {displayOrder(STAGES).map((s, i) => {
        const isUnlocked = unlocked(s.requires)
        const done = clearedStages.includes(s.id)
        const number = i + 1
        return (
          <Button
            key={s.id}
            ref={s.id === currentId ? activeRef : undefined}
            size="sm"
            className="shrink-0"
            variant={s.id === currentId ? 'default' : isUnlocked ? 'outline' : 'ghost'}
            disabled={!isUnlocked}
            onClick={() => isUnlocked && loadStage(s.id)}
            title={
              isUnlocked
                ? s.theme
                : `Stage ${s.requires != null ? ordinals.get(s.requires) : ''} をクリアで解放`
            }
          >
            {!isUnlocked ? (
              <Lock className="size-3.5" />
            ) : done ? (
              <span className="flex items-center gap-0.5">
                {number}
                <Check className="size-3" />
              </span>
            ) : (
              number
            )}
          </Button>
        )
      })}
    </div>
  )
}
