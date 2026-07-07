import { AlertTriangle, CheckCircle2, Target, Trophy } from 'lucide-react'
import { useGame } from '@/state/store'
import { STAGES, stageOrdinals } from '@/stages'

export function StageBanner() {
  const stage = useGame((s) => s.stage)
  const cleared = useGame((s) => s.cleared)
  const failed = useGame((s) => s.status === 'failed')
  const lastClear = useGame((s) => s.lastClear)

  // Show the chain position, not the stable stage id (matches the map). Fall
  // back to the id for stages outside the registry (sandbox / shared stages).
  const number = stageOrdinals(STAGES).get(stage.id) ?? stage.id

  return (
    <div className="flex min-w-0 items-center justify-between gap-4">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="shrink-0 text-xs font-medium text-muted-foreground">
            Stage {number}
          </span>
          <h1 className="truncate text-base font-semibold">{stage.theme}</h1>
        </div>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground" title={stage.objective}>
          <Target className="size-3.5 shrink-0" /> <span className="truncate">{stage.objective}</span>
        </p>
      </div>
      {cleared && (
        <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-green-50 px-2.5 py-1 text-xs font-medium text-green-600">
          <CheckCircle2 className="size-3.5 shrink-0" /> クリア
          {lastClear && <span className="tabular-nums">⏱{lastClear.time.toFixed(2)}s</span>}
          {lastClear &&
            (lastClear.isBest ? (
              <span className="flex items-center gap-0.5 text-amber-600">
                <Trophy className="size-3" />新記録
              </span>
            ) : (
              <span className="flex items-center gap-0.5 text-muted-foreground">
                <Trophy className="size-3" />最速{lastClear.best.toFixed(2)}s
              </span>
            ))}
        </div>
      )}
      {failed && (
        <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-600">
          <AlertTriangle className="size-3.5 shrink-0" /> 危険に接触！リセットして再挑戦
        </div>
      )}
    </div>
  )
}
