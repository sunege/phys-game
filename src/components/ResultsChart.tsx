import { useMemo, useState } from 'react'
import { Maximize2, Trash2 } from 'lucide-react'
import {
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { ChartLightbox } from '@/components/ChartLightbox'
import { MetricSelect } from '@/components/MetricSelect'
import { ChartBallSelect } from '@/components/ChartBallSelect'
import { useGame } from '@/state/store'
import { useProgress } from '@/state/progress'
import type { TrialLog } from '@/state/log'
import { accumulatedTrials, metricsFor, RESULT_METRICS, type Metric } from '@/state/metrics'
import { SNAPSHOT_METRICS, snapshotsFor, type Snapshot } from '@/state/snapshot'

const fmt = (n: number) => (Math.abs(n) >= 100 ? n.toFixed(0) : n.toFixed(2))

// Domain that always includes the origin (0) on each axis.
const ZERO_MIN = (dataMin: number) => Math.min(0, dataMin)
const ZERO_MAX = (dataMax: number) => Math.max(0, dataMax)

type Point = { x: number; y: number; color: string; tip: string; tipClass: string }

/** `title` labels the card inline (immersive's stacked layout); the normal grid
 *  omits it because the ChartsPanel tab already names the chart. */
export function ResultsChart({ title }: { title?: string } = {}) {
  const stage = useGame((s) => s.stage)
  const level = useGame((s) => s.observationLevel)
  const log = useGame((s) => s.log)
  const snapshots = useGame((s) => s.snapshots)
  // Axes track the player's unlocked editables (parameter axes) and observation
  // level (outcome axes) — both player-owned, so the menu grows as they progress.
  const editables = useProgress((s) => s.editables)
  const chartBallIndex = useGame((s) => s.chartBallIndex)

  // Two datasets on separate tracks: the auto-recorded trials (one row per finished
  // run) and the manual snapshots (一時停止 → タイムライン → 記録; one row per chosen
  // instant). A pulldown switches between them, each with its own metric set + axes.
  const dataset = useGame((s) => s.resultDataset)
  const setDataset = useGame((s) => s.setResultDataset)
  const isSnap = dataset === 'snapshots'

  // Axis selections live in the store so they carry over across stages (#3); the
  // two datasets keep separate selections (different metric sets).
  const trialXKey = useGame((s) => s.resultAxisX)
  const trialYKey = useGame((s) => s.resultAxisY)
  const snapXKey = useGame((s) => s.snapshotAxisX)
  const snapYKey = useGame((s) => s.snapshotAxisY)
  const xKey = isSnap ? snapXKey : trialXKey
  const yKey = isSnap ? snapYKey : trialYKey
  const setXKey = (key: string) =>
    isSnap ? useGame.getState().setSnapshotAxis('x', key) : useGame.getState().setResultAxis('x', key)
  const setYKey = (key: string) =>
    isSnap ? useGame.getState().setSnapshotAxis('y', key) : useGame.getState().setResultAxis('y', key)

  const [expanded, setExpanded] = useState(false)

  // `stage` gates per-object input axes (e.g. 斜面角度), which only apply on stages
  // that actually contain the object. Memoized so the predicate's stage.build()
  // only re-runs when the stage / level / owned levers change, not every render.
  const available = useMemo(
    () =>
      isSnap
        ? metricsFor(SNAPSHOT_METRICS, level, editables, stage)
        : metricsFor(RESULT_METRICS, level, editables, stage),
    [isSnap, level, editables, stage],
  )
  const pick = (key: string) => available.find((m) => m.key === key) ?? available[0]
  const xMetric = pick(xKey)
  const yMetric = pick(yKey)

  // Build the scatter points for the active dataset. Snapshots are already per-ball
  // (the chart's selected ball at capture); trials carry every ball, so the chart
  // plots the selected ball's per-ball outcome over the trial-level params.
  let data: Point[]
  let excluded = 0
  if (isSnap) {
    const xM = xMetric as Metric<Snapshot>
    const yM = yMetric as Metric<Snapshot>
    data = snapshotsFor(snapshots, stage.id, chartBallIndex).map((s) => ({
      x: xM.get(s),
      y: yM.get(s),
      color: '#6366f1',
      tip: `t = ${s.sample.t.toFixed(2)} s`,
      tipClass: 'text-muted-foreground',
    }))
  } else {
    const xM = xMetric as Metric<TrialLog>
    const yM = yMetric as Metric<TrialLog>
    const trials = accumulatedTrials(log, stage.id)
    excluded = log.filter((t) => t.stageId === stage.id && t.dirty).length
    data = trials.map((t) => {
      const tb = t.balls?.[chartBallIndex]
      const view = tb ? { ...t, ...tb } : t
      return {
        x: xM.get(view),
        y: yM.get(view),
        color: t.success ? '#16a34a' : '#f43f5e',
        tip: t.success ? '成功' : '失敗',
        tipClass: t.success ? 'text-green-600' : 'text-rose-500',
      }
    })
  }
  const count = data.length
  const hasAny = isSnap ? count > 0 : count + excluded > 0
  const clearData = () =>
    isSnap ? useGame.getState().clearSnapshots(stage.id) : useGame.getState().clearTrials(stage.id)

  const selectors = (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <label className="flex min-w-0 flex-1 items-center gap-1 text-xs text-muted-foreground">
          <span className="shrink-0">データ</span>
          <select
            value={dataset}
            onChange={(e) => setDataset(e.target.value as 'trials' | 'snapshots')}
            className="min-w-0 flex-1 rounded border bg-background px-1 py-0.5 text-xs"
          >
            <option value="trials">自動（クリア／リセット）</option>
            <option value="snapshots">スナップショット（記録）</option>
          </select>
        </label>
        <ChartBallSelect />
      </div>
      <div className="flex flex-nowrap items-center gap-2">
        <MetricSelect<TrialLog>
          label="縦"
          metrics={available as Metric<TrialLog>[]}
          value={yMetric.key}
          onChange={setYKey}
        />
        <MetricSelect<TrialLog>
          label="横"
          metrics={available as Metric<TrialLog>[]}
          value={xMetric.key}
          onChange={setXKey}
        />
      </div>
    </div>
  )

  const chartArea =
    data.length === 0 ? (
      <p className="py-2 text-xs text-muted-foreground">
        {isSnap
          ? '一時停止してタイムラインで時刻を選び、記録ボタンで保存します（特定の位置・時刻の瞬間値を蓄積）。'
          : 'クリア／リセットするたびに1点ずつ蓄積されます（実行中に変更した試行は除外）。'}
      </p>
    ) : (
      <div className="h-full min-h-32 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ScatterChart margin={{ top: 6, right: 10, bottom: 2, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis
              type="number"
              dataKey="x"
              tick={{ fontSize: 10 }}
              tickFormatter={fmt}
              domain={[ZERO_MIN, ZERO_MAX]}
            />
            <YAxis
              type="number"
              dataKey="y"
              tick={{ fontSize: 10 }}
              tickFormatter={fmt}
              domain={[ZERO_MIN, ZERO_MAX]}
              width={48}
            />
            <Tooltip
              isAnimationActive={false}
              cursor={{ strokeDasharray: '3 3' }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null
                const p = payload[0].payload as Point
                return (
                  <div className="rounded border bg-card px-2 py-1 text-xs shadow">
                    <div>
                      {xMetric.label}: {fmt(p.x)} {xMetric.unit}
                    </div>
                    <div>
                      {yMetric.label}: {fmt(p.y)} {yMetric.unit}
                    </div>
                    <div className={p.tipClass}>{p.tip}</div>
                  </div>
                )
              }}
            />
            <Scatter data={data} isAnimationActive={false}>
              {data.map((d, i) => (
                <Cell key={i} fill={d.color} />
              ))}
            </Scatter>
          </ScatterChart>
        </ResponsiveContainer>
      </div>
    )

  return (
    <Card className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* No title row — the tab above the panel (ChartsPanel) names the chart;
          the header keeps the count readout + actions only. */}
      <CardHeader className="gap-2 pb-2 pt-3">
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-baseline gap-2">
            {title && <span className="shrink-0 text-sm font-semibold">{title}</span>}
            <span className="text-xs text-muted-foreground">
              {count}件{!isSnap && excluded > 0 ? `（除外${excluded}）` : ''}
            </span>
          </span>
          <div className="flex items-center gap-2">
            {hasAny && (
              <button
                type="button"
                onClick={clearData}
                title={isSnap ? 'このステージのスナップショットを消去' : 'このステージの実験データを消去'}
                className="rounded p-1 text-muted-foreground transition hover:bg-rose-50 hover:text-rose-600"
              >
                <Trash2 className="size-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setExpanded(true)}
              title="拡大表示"
              className="rounded p-1 text-muted-foreground transition hover:bg-accent hover:text-foreground"
            >
              <Maximize2 className="size-3.5" />
            </button>
          </div>
        </div>
        {selectors}
      </CardHeader>
      <CardContent className="min-h-0 flex-1 pb-3">{chartArea}</CardContent>
      {expanded && (
        <ChartLightbox title="実験データ" controls={selectors} onClose={() => setExpanded(false)}>
          {chartArea}
        </ChartLightbox>
      )}
    </Card>
  )
}
