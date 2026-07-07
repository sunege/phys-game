import { useEffect, useMemo, useRef, useState } from 'react'
import { Maximize2 } from 'lucide-react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { ChartLightbox } from '@/components/ChartLightbox'
import { MetricSelect } from '@/components/MetricSelect'
import { ChartBallSelect } from '@/components/ChartBallSelect'
import { useGame } from '@/state/store'
import {
  metricsForLevel,
  REALTIME_METRICS,
  resolveMetric,
  type Metric,
  type Sample,
} from '@/state/metrics'

const COLOR = '#0ea5e9'
const fmt = (n: number) => (Math.abs(n) >= 100 ? n.toFixed(0) : n.toFixed(2))

// Domain that always includes the origin (0) on each axis.
const ZERO_MIN = (dataMin: number) => Math.min(0, dataMin)
const ZERO_MAX = (dataMax: number) => Math.max(0, dataMax)

/**
 * The stacked energy-breakdown mode (a pseudo y-axis). Selecting it switches the
 * chart from a single line to a stacked area of the energy components vs time;
 * the top of the stack is the total, which reads ~flat once heat is accounted
 * for — the conservation law made visible. Gated by the energy scope (Lv5).
 */
const ENERGY_BREAKDOWN_KEY = 'energyBreakdown'
const BREAKDOWN_OPTION: Metric<Sample> = {
  key: ENERGY_BREAKDOWN_KEY,
  label: 'エネルギー内訳',
  unit: 'J',
  group: 'エネルギー',
  minLevel: 5,
  get: () => 0,
}

/** Stacked bands, bottom → top. Elastic PE is 0 until springs exist (phase 5). */
const ENERGY_BANDS = [
  { key: 'pe', name: '位置PE', color: '#22c55e' },
  { key: 'ke', name: '運動KE', color: '#0ea5e9' },
  { key: 'elastic', name: '弾性PE', color: '#a855f7' },
  { key: 'thermal', name: '熱', color: '#f97316' },
] as const

/**
 * Reduce a long series to at most `max` evenly spaced points for rendering.
 * Always returns a *fresh* array (even under the cap): the store mutates
 * `liveSeries` in place, so returning the same reference would make React bail
 * out of the `setSamples` update and freeze the chart until the series grows past
 * `max`. Copying guarantees a new reference each poll so the chart keeps redrawing.
 */
function downsample<T>(arr: T[], max: number): T[] {
  if (arr.length <= max) return arr.slice()
  const stepBy = Math.ceil(arr.length / max)
  return arr.filter((_, i) => i % stepBy === 0)
}

/** `title` labels the card inline (immersive's stacked layout); the normal grid
 *  omits it because the ChartsPanel tab already names the chart. */
export function RealtimeChart({ title }: { title?: string } = {}) {
  const level = useGame((s) => s.observationLevel)
  const available = metricsForLevel(REALTIME_METRICS, level)
  // The energy-breakdown pseudo-axis is offered only once energy is observable.
  const yOptions: Metric<Sample>[] = level >= 5 ? [...available, BREAKDOWN_OPTION] : available

  // Axis selections live in the store so they carry over across stages (#3).
  // The component is still keyed by stage in App (it remounts to reset its
  // internal sample buffer), but the chosen axes survive that remount.
  const xKey = useGame((s) => s.realtimeAxisX)
  const yKey = useGame((s) => s.realtimeAxisY)
  const setXKey = (key: string) => useGame.getState().setRealtimeAxis('x', key)
  const setYKey = (key: string) => useGame.getState().setRealtimeAxis('y', key)

  const breakdownMode = level >= 5 && yKey === ENERGY_BREAKDOWN_KEY
  const xMetric = resolveMetric(REALTIME_METRICS, xKey, level)
  // Resolve the (possibly carried-over) y key, falling back to a meaningful axis
  // — speed if observable, else position-y — rather than the generic first axis
  // (time), which would be nonsensical on the y-axis.
  const yMetric =
    yOptions.find((m) => m.key === yKey) ??
    available.find((m) => m.key === 'speed') ??
    available.find((m) => m.key === 'y') ??
    available[0]

  // Which ball the chart plots (#2). Shared with the results chart.
  const chartBallIndex = useGame((s) => s.chartBallIndex)

  // Poll the selected ball's series at ~12 Hz (the sim mutates it in place at
  // 60 Hz). Store the downsampled raw samples; the chart shapes them per the chosen
  // axes. Re-snapshot when the series length changes (it grows each running frame,
  // resets to 0 on run/reset) or when the selected ball changes — so an idle chart
  // doesn't re-render 12×/s but a ball switch updates at once.
  const [samples, setSamples] = useState<Sample[]>([])
  const lastKeyRef = useRef('')
  useEffect(() => {
    const read = () => {
      const all = useGame.getState().liveSeriesAll
      const series = all[chartBallIndex] ?? all[0] ?? []
      const key = `${chartBallIndex}:${series.length}`
      if (key === lastKeyRef.current) return
      lastKeyRef.current = key
      setSamples(downsample(series, 400))
    }
    read()
    const id = setInterval(read, 80)
    return () => clearInterval(id)
  }, [chartBallIndex])

  const data = useMemo(
    () => samples.map((s) => ({ x: xMetric.get(s), y: yMetric.get(s) })),
    [samples, xMetric, yMetric],
  )
  const energyData = useMemo(
    () =>
      samples.map((s) => ({
        x: s.t,
        pe: s.pe,
        ke: s.ke,
        elastic: s.elasticPE,
        thermal: s.thermal,
      })),
    [samples],
  )

  const lastSample = samples.length ? samples[samples.length - 1] : null
  const [expanded, setExpanded] = useState(false)

  const selectors = (
    <div className="flex flex-nowrap items-center gap-2">
      <MetricSelect<Sample>
        label="縦"
        metrics={yOptions}
        value={breakdownMode ? ENERGY_BREAKDOWN_KEY : yMetric.key}
        onChange={setYKey}
      />
      {!breakdownMode && (
        <MetricSelect<Sample>
          label="横"
          metrics={available as Metric<Sample>[]}
          value={xMetric.key}
          onChange={setXKey}
        />
      )}
      <ChartBallSelect />
    </div>
  )

  const lineChart = (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data} margin={{ top: 6, right: 10, bottom: 2, left: 0 }}>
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
            const p = payload[0].payload as { x: number; y: number }
            return (
              <div className="rounded border bg-card px-2 py-1 text-xs shadow">
                <div>
                  {xMetric.label}: {fmt(p.x)} {xMetric.unit}
                </div>
                <div>
                  {yMetric.label}: {fmt(p.y)} {yMetric.unit}
                </div>
              </div>
            )
          }}
        />
        <Line
          type="linear"
          dataKey="y"
          stroke={COLOR}
          strokeWidth={2}
          dot={false}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  )

  const energyChart = (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={energyData} margin={{ top: 6, right: 10, bottom: 2, left: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
        <XAxis
          type="number"
          dataKey="x"
          tick={{ fontSize: 10 }}
          tickFormatter={fmt}
          domain={[ZERO_MIN, ZERO_MAX]}
        />
        <YAxis type="number" tick={{ fontSize: 10 }} tickFormatter={fmt} domain={[0, ZERO_MAX]} width={48} />
        <Tooltip
          isAnimationActive={false}
          cursor={{ strokeDasharray: '3 3' }}
          content={({ active, payload }) => {
            if (!active || !payload?.length) return null
            const p = payload[0].payload as Record<string, number>
            const total = p.pe + p.ke + p.elastic + p.thermal
            return (
              <div className="rounded border bg-card px-2 py-1 text-xs shadow">
                <div>時間: {fmt(p.x)} s</div>
                {ENERGY_BANDS.map((b) => (
                  <div key={b.key} style={{ color: b.color }}>
                    {b.name}: {fmt(p[b.key])} J
                  </div>
                ))}
                <div className="mt-0.5 border-t pt-0.5 font-medium">総: {fmt(total)} J</div>
              </div>
            )
          }}
        />
        <Legend wrapperStyle={{ fontSize: 11 }} />
        {ENERGY_BANDS.map((b) => (
          <Area
            key={b.key}
            type="linear"
            dataKey={b.key}
            stackId="e"
            name={b.name}
            stroke={b.color}
            fill={b.color}
            fillOpacity={0.5}
            strokeWidth={1.5}
            dot={false}
            isAnimationActive={false}
          />
        ))}
      </AreaChart>
    </ResponsiveContainer>
  )

  const chart = breakdownMode ? energyChart : lineChart
  const readout = breakdownMode
    ? lastSample
      ? `総 ${fmt(lastSample.ke + lastSample.pe + lastSample.elasticPE + lastSample.thermal)} J`
      : null
    : lastSample
      ? `${yMetric.label} ${fmt(yMetric.get(lastSample))} ${yMetric.unit}`
      : null

  return (
    <Card className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* No title row — the tab above the panel (ChartsPanel) names the chart;
          the header keeps the live readout + expand affordance only. */}
      <CardHeader className="gap-2 pb-2 pt-3">
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-baseline gap-2">
            {title && <span className="shrink-0 text-sm font-semibold">{title}</span>}
            <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">
              {readout ?? '—'}
            </span>
          </span>
          <button
            type="button"
            onClick={() => setExpanded(true)}
            title="拡大表示"
            className="rounded p-1 text-muted-foreground transition hover:bg-accent hover:text-foreground"
          >
            <Maximize2 className="size-3.5" />
          </button>
        </div>
        {selectors}
      </CardHeader>
      <CardContent className="min-h-0 flex-1 pb-3">
        <div className="h-full min-h-32 w-full">{chart}</div>
      </CardContent>
      {expanded && (
        <ChartLightbox title="リアルタイム" controls={selectors} onClose={() => setExpanded(false)}>
          {chart}
        </ChartLightbox>
      )}
    </Card>
  )
}
