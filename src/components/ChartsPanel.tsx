import { useState } from 'react'
import { ChartLine, ChevronsLeft, ChevronsRight } from 'lucide-react'
import { RealtimeChart } from '@/components/RealtimeChart'
import { ResultsChart } from '@/components/ResultsChart'
import { useGame } from '@/state/store'

/**
 * The left chart column as one tabbed panel (リアルタイム / 実験データ) with a
 * collapse toggle — replaces the two always-stacked chart cards, so each chart
 * gets the full column height and the column can fold away entirely to give the
 * canvas more width.
 *
 * Both charts stay **mounted** while hidden (`hidden` class, not unmount):
 * RealtimeChart's polling keeps its buffer warm and the `rt-`/`res-` stage keys
 * keep their reset-on-stage-change behaviour. Recharts' ResponsiveContainer
 * re-measures via ResizeObserver when the tab becomes visible again.
 *
 * `collapsed` state lives in the parent (ExperimentView) because it changes the
 * surrounding grid template.
 */
export function ChartsPanel({ onCollapse }: { onCollapse: () => void }) {
  const stageId = useGame((s) => s.stage.id)
  const [tab, setTab] = useState<'rt' | 'res'>('rt')

  const tabBtn = (active: boolean) =>
    [
      'flex-1 rounded-md px-2 py-1 text-xs font-medium transition',
      active ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
    ].join(' ')

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
      <div className="flex shrink-0 items-center gap-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-0.5 rounded-lg bg-muted p-0.5">
          <button type="button" className={tabBtn(tab === 'rt')} onClick={() => setTab('rt')}>
            リアルタイム
          </button>
          <button type="button" className={tabBtn(tab === 'res')} onClick={() => setTab('res')}>
            実験データ
          </button>
        </div>
        <button
          type="button"
          onClick={onCollapse}
          title="グラフをたたむ（キャンバスを広く使う）"
          className="flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-muted hover:text-foreground"
        >
          <ChevronsLeft className="size-4" />
        </button>
      </div>
      <div className={tab === 'rt' ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'hidden'}>
        <RealtimeChart key={`rt-${stageId}`} />
      </div>
      <div className={tab === 'res' ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'hidden'}>
        <ResultsChart key={`res-${stageId}`} />
      </div>
    </div>
  )
}

/** The folded chart column: a slim vertical strip that reopens the panel. */
export function ChartsPanelCollapsed({ onExpand }: { onExpand: () => void }) {
  return (
    <button
      type="button"
      onClick={onExpand}
      title="グラフを開く"
      className="flex h-full w-9 flex-col items-center gap-2 rounded-xl border bg-card py-3 text-muted-foreground transition hover:bg-accent hover:text-foreground"
    >
      <ChevronsRight className="size-4" />
      <ChartLine className="size-4" />
      <span className="text-[11px] font-medium tracking-wider [writing-mode:vertical-rl]">
        グラフ
      </span>
    </button>
  )
}
