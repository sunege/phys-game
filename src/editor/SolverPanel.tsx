import { useState } from 'react'
import type { StageData } from '@/stages'
import { Button } from '@/components/ui/button'
import { Section } from './fields'
import { sweepSolvability, type SolveExample, type SolveReport } from './solver'

const fmt = (n: number) => String(Math.round(n * 100) / 100)

function describeExample(ex: SolveExample): string {
  const parts = [
    `G=${fmt(ex.params.gravityEnabled ? ex.params.gravityG : 0)}`,
    `μ=${fmt(ex.params.friction)}`,
  ]
  if (ex.params.drag) parts.push(`抵抗=${fmt(ex.params.drag)}`)
  if (ex.params.electricField)
    parts.push(`E(${fmt(ex.params.electricField.x)}, ${fmt(ex.params.electricField.y)})`)
  if (ex.params.magneticField) parts.push(`B=${fmt(ex.params.magneticField)}`)
  if (ex.mass !== undefined) parts.push(`質量=${fmt(ex.mass)}`)
  if (ex.restitution !== undefined) parts.push(`反発=${fmt(ex.restitution)}`)
  if (ex.position) parts.push(`位置(${fmt(ex.position.x)}, ${fmt(ex.position.y)})`)
  if (ex.velocity) parts.push(`初速(${fmt(ex.velocity.x)}, ${fmt(ex.velocity.y)})`)
  return parts.join(' · ')
}

export function SolverPanel({
  doc,
  onPreview,
}: {
  doc: StageData
  onPreview: (ex: SolveExample) => void
}) {
  const [report, setReport] = useState<SolveReport | null>(null)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = () => {
    setRunning(true)
    setReport(null)
    setError(null)
    // Defer so the "計算中" state paints before the (synchronous) sweep runs.
    setTimeout(() => {
      try {
        setReport(sweepSolvability(doc))
      } catch (e) {
        setError((e as Error).message)
      } finally {
        setRunning(false)
      }
    }, 30)
  }

  return (
    <Section title="解の探索 (ソルバビリティ)">
      <p className="text-xs text-muted-foreground">
        編集可能な値（重力/摩擦/初期位置/初速度）を格子状に振ってシミュレートし、メイン目標と各エクストラ目標が
        到達可能かを確認します（粗いサンプリング）。
      </p>
      <Button size="sm" variant="secondary" disabled={running} onClick={run}>
        {running ? '計算中…' : '解を探索'}
      </Button>

      {error && <span className="text-xs text-red-600">探索できません: {error}</span>}

      {report && (
        <div className="flex flex-col gap-2">
          <div className="text-xs text-muted-foreground">
            {report.combos} 通りを試行{report.truncated && '（格子を間引き）'}・編集後は再探索してください
          </div>
          {report.targets.map((t) => (
            <div key={t.id} className="rounded border p-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium">
                  <span className={t.solved ? 'text-green-600' : 'text-red-600'}>
                    {t.solved ? '✓' : '✗'}
                  </span>{' '}
                  {t.label}
                </span>
                <span className="text-muted-foreground">{t.count} 解</span>
              </div>
              {t.solved && t.example && (
                <div className="mt-1 flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {describeExample(t.example)}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => t.example && onPreview(t.example)}
                  >
                    適用してテスト
                  </Button>
                </div>
              )}
              {!t.solved && (
                <p className="mt-1 text-[11px] text-red-600">
                  この範囲では到達できる組み合わせが見つかりませんでした
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </Section>
  )
}
