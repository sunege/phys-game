import { useGame } from '@/state/store'
import { gradePrediction, pathDeviation } from '@/state/prediction'

/**
 * Prediction score (phase 7 B-4). After a run that the player predicted (drew a
 * path for), grade the guess against the actual recorded trajectory and show a
 * star rating + mean deviation. Display only — reads the (non-reactive)
 * predictedPath / liveSeries on demand, gated to re-render on the status change
 * to a stopped state (when both paths are fully populated).
 */
export function PredictionScore() {
  const status = useGame((s) => s.status)
  const cleared = useGame((s) => s.cleared)
  // Grade once the run has cleared (which keeps running) or failed.
  if (!cleared && status !== 'failed') return null

  const { predictedPath, liveSeries } = useGame.getState()
  if (predictedPath.length < 2 || liveSeries.length < 2) return null

  const dev = pathDeviation(predictedPath, liveSeries)
  if (!Number.isFinite(dev)) return null
  const grade = gradePrediction(dev)

  return (
    <div className="flex items-center justify-center gap-3 rounded-lg border bg-card px-4 py-2 text-sm">
      <span className="font-medium text-muted-foreground">予想の精度</span>
      <span className="text-amber-500" title={`${grade.stars} / 5`}>
        {'★'.repeat(grade.stars)}
        {'☆'.repeat(5 - grade.stars)}
      </span>
      <span className="text-foreground">{grade.label}</span>
      <span className="tabular-nums text-muted-foreground">平均ズレ {dev.toFixed(2)} m</span>
    </div>
  )
}
