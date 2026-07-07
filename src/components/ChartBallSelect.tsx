import { useMemo } from 'react'
import { useGame } from '@/state/store'
import { bodyLabel } from '@/render/renderer'

/**
 * Ball picker for the charts (#2). Shown only when the stage has more than one
 * ball; the labels (ボール1/2/…) follow the same order as the trail colours, so a
 * selected ball lines up with its trajectory. The choice (`chartBallIndex`) is
 * shared by the realtime and results charts.
 */
export function ChartBallSelect() {
  const stage = useGame((s) => s.stage)
  const chartBallIndex = useGame((s) => s.chartBallIndex)
  const setChartBallIndex = useGame((s) => s.setChartBallIndex)
  // Bodies are stable per stage; derive them from the (reactive) stage def rather
  // than the live world (mutated in place, not selectable).
  const balls = useMemo(() => stage.build().balls, [stage])
  const count = balls.length
  if (count <= 1) return null

  return (
    <label className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
      物体
      <select
        value={Math.min(chartBallIndex, count - 1)}
        onChange={(e) => setChartBallIndex(Number(e.target.value))}
        className="rounded border bg-background px-1 py-0.5 text-xs"
      >
        {balls.map((_, i) => (
          <option key={i} value={i}>
            {bodyLabel(balls, i)}
          </option>
        ))}
      </select>
    </label>
  )
}
