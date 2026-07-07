import type { ExtraGoalCondition, ExtraGoalData, GoalMetric, StageData } from '@/stages'
import { Button } from '@/components/ui/button'
import { uniqueId } from './doc'
import { NumberField, Row, Section, Select, TextField } from './fields'

/** A single leaf condition (no nested `and`). */
type Leaf = Exclude<ExtraGoalCondition, { kind: 'and' }>
type LeafKind = Leaf['kind']

const KIND_OPTIONS: { value: LeafKind; label: string }[] = [
  { value: 'initSpeedAtMost', label: '初速 ≤' },
  { value: 'initSpeedAtLeast', label: '初速 ≥' },
  { value: 'gravityAtMost', label: '重力G ≤' },
  { value: 'gravityAtLeast', label: '重力G ≥' },
  { value: 'frictionAtMost', label: '摩擦 ≤' },
  { value: 'frictionAtLeast', label: '摩擦 ≥' },
  { value: 'durationAtMost', label: '所要時間 ≤' },
  { value: 'durationAtLeast', label: '所要時間 ≥' },
  { value: 'range', label: '範囲 (パラメータ)' },
]

/** Parameters offered by the `range` clause (mirrors GOAL_METRICS): editable
 *  levers, plus the run's initial position / initial velocity components and the
 *  velocity at the goal. */
const METRIC_OPTIONS: { value: GoalMetric; label: string }[] = [
  { value: 'initSpeed', label: '初速の大きさ' },
  { value: 'initVx', label: '初速x' },
  { value: 'initVy', label: '初速y' },
  { value: 'initX', label: '初期位置x' },
  { value: 'initY', label: '初期位置y' },
  { value: 'goalSpeed', label: 'ゴール速さ' },
  { value: 'goalVx', label: 'ゴール速度x' },
  { value: 'goalVy', label: 'ゴール速度y' },
  { value: 'gravity', label: '重力G' },
  { value: 'friction', label: '摩擦μ' },
  { value: 'drag', label: '空気抵抗' },
  { value: 'mass', label: '質量' },
  { value: 'charge', label: '電荷' },
  { value: 'springK', label: 'バネ定数' },
  { value: 'ropeLength', label: '糸の長さ' },
  { value: 'electricField', label: '電場' },
  { value: 'magneticField', label: '磁場' },
]

/** Flatten a stored condition into a list of leaf clauses (AND-combined). */
function toClauses(cond: ExtraGoalCondition): Leaf[] {
  if (cond.kind === 'and') return cond.of.filter((c): c is Leaf => c.kind !== 'and')
  return [cond]
}

/** Combine leaf clauses back into one condition (single clause stays flat). */
function fromClauses(clauses: Leaf[]): ExtraGoalCondition {
  return clauses.length === 1 ? clauses[0] : { kind: 'and', of: clauses }
}

/** Switch a clause's kind, carrying over a sensible payload for the new shape. */
function changeKind(prev: Leaf, kind: LeafKind): Leaf {
  if (kind === 'range') {
    return prev.kind === 'range' ? prev : { kind: 'range', metric: 'mass', min: 0, max: 1 }
  }
  return { kind, value: prev.kind === 'range' ? 0 : prev.value }
}

export function ExtraGoalEditor({ doc, onChange }: { doc: StageData; onChange: (next: StageData) => void }) {
  const goals = doc.extraGoals ?? []
  const setGoals = (next: ExtraGoalData[]) => onChange({ ...doc, extraGoals: next })

  const updateGoal = (i: number, patch: Partial<ExtraGoalData>) =>
    setGoals(goals.map((g, j) => (j === i ? { ...g, ...patch } : g)))

  const addGoal = () => {
    const ids = new Set(goals.map((g) => g.id))
    setGoals([
      ...goals,
      {
        id: uniqueId('extra', ids),
        label: '新しい目標',
        hint: '',
        coins: 5,
        condition: { kind: 'initSpeedAtLeast', value: 3 },
      },
    ])
  }

  return (
    <Section title="エクストラ目標">
      <div className="flex flex-col gap-3">
        {goals.map((goal, i) => {
          const clauses = toClauses(goal.condition)
          const setClauses = (next: Leaf[]) => updateGoal(i, { condition: fromClauses(next) })
          const updateClause = (ci: number, next: Leaf) =>
            setClauses(clauses.map((x, j) => (j === ci ? next : x)))
          return (
            <div key={i} className="flex flex-col gap-1 rounded border p-2">
              <Row label="id">
                <TextField value={goal.id} onChange={(id) => updateGoal(i, { id })} className="w-28" />
              </Row>
              <Row label="ラベル">
                <TextField value={goal.label} onChange={(label) => updateGoal(i, { label })} className="w-36" />
              </Row>
              <Row label="ヒント">
                <TextField value={goal.hint} onChange={(hint) => updateGoal(i, { hint })} className="w-36" />
              </Row>
              <Row label="コイン">
                <NumberField value={goal.coins} step={1} onChange={(coins) => updateGoal(i, { coins })} />
              </Row>
              <div className="mt-1 flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">条件 (すべて満たす)</span>
                {clauses.map((c, ci) => (
                  <div key={ci} className="flex flex-wrap items-center gap-1">
                    <Select
                      value={c.kind}
                      options={KIND_OPTIONS}
                      onChange={(kind) => updateClause(ci, changeKind(c, kind))}
                    />
                    {c.kind === 'range' ? (
                      <>
                        <Select
                          value={c.metric}
                          options={METRIC_OPTIONS}
                          onChange={(metric) => updateClause(ci, { ...c, metric })}
                        />
                        <BoundField label="≥" value={c.min} onChange={(min) => updateClause(ci, { ...c, min })} />
                        <BoundField label="≤" value={c.max} onChange={(max) => updateClause(ci, { ...c, max })} />
                      </>
                    ) : (
                      <NumberField value={c.value} onChange={(value) => updateClause(ci, { ...c, value })} />
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={clauses.length <= 1}
                      onClick={() => setClauses(clauses.filter((_, j) => j !== ci))}
                    >
                      ×
                    </Button>
                  </div>
                ))}
                <button
                  className="self-start text-xs text-muted-foreground underline"
                  onClick={() => setClauses([...clauses, { kind: 'initSpeedAtLeast', value: 3 }])}
                >
                  + 条件を追加
                </button>
              </div>
              <div className="flex justify-end">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setGoals(goals.filter((_, j) => j !== i))}
                >
                  目標を削除
                </Button>
              </div>
            </div>
          )
        })}
        <Button size="sm" variant="secondary" onClick={addGoal}>
          + エクストラ目標を追加
        </Button>
      </div>
    </Section>
  )
}

/** An optional numeric bound for a range clause: a checkbox enables it, then a
 *  number field edits it; unchecking clears it (undefined = no bound on that side). */
function BoundField({
  label,
  value,
  onChange,
}: {
  label: string
  value: number | undefined
  onChange: (v: number | undefined) => void
}) {
  return (
    <span className="flex items-center gap-1">
      <input
        type="checkbox"
        className="h-3.5 w-3.5"
        checked={value !== undefined}
        onChange={(e) => onChange(e.target.checked ? 0 : undefined)}
      />
      <span className="text-muted-foreground">{label}</span>
      {value !== undefined && <NumberField value={value} onChange={onChange} />}
    </span>
  )
}
