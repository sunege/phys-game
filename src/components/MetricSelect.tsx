import type { Metric } from '@/state/metrics'

/** Group metrics into <optgroup>s, preserving first-seen group order. */
function groupMetrics<T>(metrics: Metric<T>[]): { group: string; items: Metric<T>[] }[] {
  const groups: { group: string; items: Metric<T>[] }[] = []
  for (const m of metrics) {
    let g = groups.find((x) => x.group === m.group)
    if (!g) {
      g = { group: m.group, items: [] }
      groups.push(g)
    }
    g.items.push(m)
  }
  return groups
}

/** A compact labelled <select> for choosing a graph axis from a metric list. */
export function MetricSelect<T>({
  label,
  metrics,
  value,
  onChange,
}: {
  label: string
  metrics: Metric<T>[]
  value: string
  onChange: (key: string) => void
}) {
  // Cluster the options into <optgroup>s by category so the right axis stays easy
  // to find as the menu grows with progression. A single group is rendered flat
  // (no header) to avoid a lone redundant heading.
  const groups = groupMetrics(metrics)
  const flat = groups.length <= 1
  return (
    <label className="flex min-w-0 flex-1 items-center gap-1 text-[11px]">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="min-w-0 flex-1 truncate rounded border border-input bg-background px-1 py-0.5 text-[11px] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        {flat
          ? metrics.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
                {m.unit ? ` (${m.unit})` : ''}
              </option>
            ))
          : groups.map((g) => (
              <optgroup key={g.group} label={g.group}>
                {g.items.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.label}
                    {m.unit ? ` (${m.unit})` : ''}
                  </option>
                ))}
              </optgroup>
            ))}
      </select>
    </label>
  )
}
