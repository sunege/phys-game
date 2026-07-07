import { useState } from 'react'
import { ChartsPanel, ChartsPanelCollapsed } from '@/components/ChartsPanel'
import { ExperimentCanvas } from '@/components/ExperimentCanvas'
import { EditorPanel } from '@/components/EditorPanel'
import { ExtraGoalsPanel } from '@/components/ExtraGoalsPanel'
import { PlaybackDock } from '@/components/PlaybackDock'
import { PredictionScore } from '@/components/PredictionScore'
import { ImmersiveView } from '@/components/ImmersiveView'
import { CalculatorPanel } from '@/components/CalculatorPanel'
import { useGame } from '@/state/store'

/**
 * The experiment layout, canvas-first: a collapsible tabbed chart panel (left),
 * the live canvas with the floating transport dock over its bottom edge
 * (center), and the parameter editor + extra goals (right). Reads everything
 * from the game store, so it works anywhere the store has a stage loaded — the
 * play screen, and the dev editor's "ゲームで実験" mode (which loads the edited
 * stage into the store as a sandbox).
 */
export function ExperimentView() {
  const sandbox = useGame((s) => s.sandbox)
  const immersive = useGame((s) => s.immersive)
  const calculatorOpen = useGame((s) => s.calculatorOpen)
  const [chartsOpen, setChartsOpen] = useState(true)

  // Immersive mode swaps the whole layout for the edge-panel fullscreen view.
  // It owns the single shared <ExperimentCanvas/>, so we must not also render the
  // normal grid (two canvases = two RAF loops = double-stepped physics). The
  // calculator is a fixed overlay, so it rides along in either layout.
  if (immersive)
    return (
      <>
        <ImmersiveView />
        {calculatorOpen && <CalculatorPanel />}
      </>
    )

  return (
    <>
    <div
      className={[
        'grid min-h-0 min-w-0 flex-1 gap-3',
        chartsOpen
          ? 'grid-cols-[clamp(220px,20vw,300px)_minmax(0,1fr)_clamp(240px,22vw,300px)]'
          : 'grid-cols-[auto_minmax(0,1fr)_clamp(240px,22vw,300px)]',
      ].join(' ')}
    >
      {/* flex-col (not grid) so the cards' width is constrained to the column
          and can't grow to their content's intrinsic width (which would push
          the graph axis dropdowns past the column edge). */}
      <aside className="flex min-h-0 min-w-0 flex-col">
        {chartsOpen ? (
          <ChartsPanel onCollapse={() => setChartsOpen(false)} />
        ) : (
          <ChartsPanelCollapsed onExpand={() => setChartsOpen(true)} />
        )}
      </aside>

      <main className="flex min-h-0 min-w-0 flex-col gap-3">
        {/* The transport dock floats over the canvas bottom (video-player style)
            instead of stacking below it, so the canvas keeps the height. */}
        <div className="relative min-h-0 flex-1">
          <ExperimentCanvas />
          <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center px-3">
            <div className="w-[min(46rem,100%)]">
              <PlaybackDock />
            </div>
          </div>
        </div>
        <PredictionScore />
      </main>

      <aside className="flex min-h-0 min-w-0 flex-col gap-3">
        <div className="min-h-0 flex-1">
          <EditorPanel />
        </div>
        {!sandbox && <ExtraGoalsPanel />}
      </aside>
    </div>
    {calculatorOpen && <CalculatorPanel />}
    </>
  )
}
