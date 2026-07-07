import { useEffect, useMemo, useRef } from 'react'
import { Check, Eye, Lock, Star } from 'lucide-react'
import type { StageDef } from '@/stages'

/**
 * The stage map as an actual **node map** (skill-tree style), replacing the flat
 * card grid: every stage is a node, and each `requires` edge is drawn as a
 * connector from the prerequisite down to the stage it unlocks — so which stage
 * leads where is visible at a glance.
 *
 * `requires` is a single parent id, so the stages form a forest. Layout is a
 * classic tidy-tree pass in slot units: leaves are placed left-to-right in
 * display order, parents centred over their children, depth = distance from the
 * root. Roots (stages with no prerequisite) sit at the top, side by side in
 * display order. Pure computation — no layout library.
 *
 * Visual language:
 *  - node tint = state (locked ghost / cleared green / playable / つぎはここ ring)
 *  - number badge colour = メイン (indigo, gates other stages) vs サブ (slate)
 *  - edge = solid indigo to a main child, dashed slate to a sub child; green
 *    once that child is cleared, faint while it's still locked.
 * The map pans by scrolling (both axes) and auto-centres on the "next" node.
 */

const NODE_W = 168
const NODE_H = 88
const SLOT_W = NODE_W + 36
const SLOT_H = NODE_H + 52
const PAD = 24

type Placed = { stage: StageDef; x: number; y: number }
type Edge = { from: Placed; to: Placed }

/**
 * Trunk-based layout (not a tidy tree — that gives every leaf its own column,
 * which spreads a 50-stage forest so wide the edges turn into near-horizontal
 * lines). Instead it exploits the data's shape: a sub stage is by definition
 * *not* a prerequisite, i.e. always a leaf, while main stages form the trunk.
 *
 *  - the first main child continues straight down its parent's column, so the
 *    progression route reads as a vertical spine;
 *  - additional main children (branch routes) start new columns to the right;
 *  - sub leaves fan out beside their parent (+1, −1, +2, … columns) one row
 *    below, keeping every requires-edge short and local.
 *
 * A (depth, column) occupancy map resolves collisions between neighbouring
 * subtrees by shifting outward. Main subtrees are placed before sub leaves so
 * the spine claims its column all the way down first.
 */
function layoutForest(
  ordered: StageDef[],
  mainIds: Set<number>,
): { nodes: Placed[]; edges: Edge[]; w: number; h: number } {
  const byId = new Map(ordered.map((s) => [s.id, s]))
  const children = new Map<number, StageDef[]>()
  const roots: StageDef[] = []
  for (const s of ordered) {
    // Dangling requires (stage removed in the editor) degrades to a root.
    if (s.requires != null && byId.has(s.requires) && s.requires !== s.id) {
      const list = children.get(s.requires) ?? []
      list.push(s)
      children.set(s.requires, list)
    } else {
      roots.push(s)
    }
  }

  const occupied = new Set<string>()
  const at = (depth: number, col: number) => `${depth}:${col}`
  // Nearest free column to `want` at this depth, searching outward.
  const claim = (depth: number, want: number): number => {
    if (!occupied.has(at(depth, want))) return want
    for (let off = 1; off < ordered.length + 1; off++) {
      if (!occupied.has(at(depth, want + off))) return want + off
      if (!occupied.has(at(depth, want - off))) return want - off
    }
    return want
  }

  const pos = new Map<number, { col: number; depth: number }>()
  const visited = new Set<number>()
  let maxCol = 0
  const place = (s: StageDef, depth: number, wantCol: number) => {
    if (visited.has(s.id)) return // cycle guard (the requires DAG test enforces none)
    visited.add(s.id)
    const col = claim(depth, wantCol)
    occupied.add(at(depth, col))
    pos.set(s.id, { col, depth })
    maxCol = Math.max(maxCol, col)
    const kids = children.get(s.id) ?? []
    const mains = kids.filter((k) => mainIds.has(k.id))
    const subs = kids.filter((k) => !mainIds.has(k.id))
    // Trunks first (claim the spine down), then leaves fan out around it.
    mains.forEach((m, i) => place(m, depth + 1, col + i))
    subs.forEach((sub, i) => {
      const off = Math.ceil((i + 1) / 2) * (i % 2 === 0 ? 1 : -1) // +1, −1, +2, −2…
      place(sub, depth + 1, col + off)
    })
  }
  // Roots that head an actual chain anchor spines (first at column 0, later
  // ones to the right of everything placed so far). Isolated roots — stages
  // with neither prerequisite nor dependants (typically WIP stages not yet
  // linked into the progression) — would otherwise each claim a column in one
  // endless top row, so they wrap into a compact 2-wide cluster on the right.
  const chainRoots = roots.filter((r) => children.has(r.id))
  const isolated = roots.filter((r) => !children.has(r.id))
  chainRoots.forEach((r, i) => place(r, 0, i === 0 ? 0 : maxCol + 1))
  const clusterCol = chainRoots.length ? maxCol + 1 : 0
  isolated.forEach((r, i) => place(r, Math.floor(i / 2), clusterCol + (i % 2)))

  // Normalise columns (subs can go negative) and convert to px centres.
  let minCol = 0
  for (const p of pos.values()) minCol = Math.min(minCol, p.col)
  let maxDepth = 0
  for (const p of pos.values()) maxDepth = Math.max(maxDepth, p.depth)
  const toPx = (s: StageDef): Placed => {
    const p = pos.get(s.id)!
    return {
      stage: s,
      x: PAD + (p.col - minCol) * SLOT_W + NODE_W / 2,
      y: PAD + p.depth * SLOT_H + NODE_H / 2,
    }
  }
  const nodes = ordered.filter((s) => pos.has(s.id)).map(toPx)
  const nodeById = new Map(nodes.map((n) => [n.stage.id, n]))
  const edges: Edge[] = []
  for (const [parentId, kids] of children) {
    const from = nodeById.get(parentId)
    if (!from) continue
    for (const k of kids) {
      const to = nodeById.get(k.id)
      if (to) edges.push({ from, to })
    }
  }
  return {
    nodes,
    edges,
    w: PAD * 2 + (maxCol - minCol + 1) * SLOT_W - (SLOT_W - NODE_W),
    h: PAD * 2 + (maxDepth + 1) * SLOT_H - (SLOT_H - NODE_H),
  }
}

export function StageMap({
  stages,
  numbers,
  mainIds,
  cleared,
  nextId,
  doneCount,
  bestTimes,
  onSelect,
}: {
  /** Stages in display order (drives sibling order and the leaf cursor). */
  stages: StageDef[]
  /** Stage id → display number (matches the hero and the old grid numbering). */
  numbers: Map<number, number>
  mainIds: Set<number>
  cleared: number[]
  /** The つづきから target stage (accented + auto-centred), if any. */
  nextId?: number
  doneCount: (stageId: number) => number
  bestTimes: Record<number, number>
  onSelect: (id: number) => void
}) {
  const { nodes, edges, w, h } = useMemo(() => layoutForest(stages, mainIds), [stages, mainIds])
  const isCleared = (id: number) => cleared.includes(id)
  const isUnlocked = (s: StageDef) => s.requires == null || cleared.includes(s.requires)

  // Centre the viewport on the "next" node when the map opens.
  const nextRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    nextRef.current?.scrollIntoView({ block: 'center', inline: 'center' })
  }, [])

  return (
    <div className="relative" style={{ width: w, height: h }}>
      {/* Connectors underneath the nodes. */}
      <svg width={w} height={h} className="absolute inset-0" aria-hidden="true">
        {edges.map(({ from, to }) => {
          const x1 = from.x
          const y1 = from.y + NODE_H / 2
          const x2 = to.x
          const y2 = to.y - NODE_H / 2
          const sub = !mainIds.has(to.stage.id)
          const color = isCleared(to.stage.id)
            ? '#22c55e' // cleared: the path you've walked
            : isUnlocked(to.stage)
              ? sub
                ? '#94a3b8'
                : '#818cf8' // reachable: slate (sub) / indigo (main)
              : '#e2e8f0' // still locked: faint
          return (
            <path
              key={`${from.stage.id}-${to.stage.id}`}
              d={`M ${x1} ${y1} C ${x1} ${y1 + 28}, ${x2} ${y2 - 28}, ${x2} ${y2}`}
              fill="none"
              stroke={color}
              strokeWidth={2}
              strokeDasharray={sub ? '5 4' : undefined}
            />
          )
        })}
      </svg>

      {nodes.map(({ stage, x, y }) => {
        const unlocked = isUnlocked(stage)
        const done = isCleared(stage.id)
        const isNext = stage.id === nextId
        const main = mainIds.has(stage.id)
        const number = numbers.get(stage.id)
        const total = stage.extraGoals?.length ?? 0
        const stars = doneCount(stage.id)
        const best = bestTimes[stage.id]
        const style = {
          left: x - NODE_W / 2,
          top: y - NODE_H / 2,
          width: NODE_W,
          height: NODE_H,
        }

        if (!unlocked) {
          const reqNumber = stage.requires != null ? numbers.get(stage.requires) : undefined
          return (
            <div
              key={stage.id}
              style={style}
              title={`Stage ${reqNumber} をクリアで解放`}
              className="absolute flex flex-col justify-center gap-1 rounded-xl border border-dashed border-border bg-muted/20 px-3 text-muted-foreground/70"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <Lock className="size-3.5 shrink-0" />
                <span className="truncate text-xs">{stage.theme}</span>
              </div>
              <span className="text-[10px] text-muted-foreground/60">
                Stage {reqNumber} をクリアで解放
              </span>
            </div>
          )
        }

        return (
          <button
            key={stage.id}
            ref={isNext ? nextRef : undefined}
            type="button"
            style={style}
            onClick={() => onSelect(stage.id)}
            title={stage.objective}
            className={[
              'absolute flex flex-col justify-center gap-1 rounded-xl border px-3 text-left transition hover:shadow-md',
              done
                ? 'border-green-500/50 bg-green-50/80 hover:bg-green-50'
                : 'bg-card hover:bg-primary/5',
              isNext ? 'border-primary ring-2 ring-primary/30' : done ? '' : 'border-primary/40',
            ].join(' ')}
          >
            <div className="flex min-w-0 items-center gap-1.5">
              <span
                title={main ? '進行ルート上のステージ（ほかのステージの前提）' : 'わき道のステージ'}
                className={[
                  'flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold',
                  done
                    ? 'bg-green-100 text-green-700'
                    : main
                      ? 'bg-indigo-100 text-indigo-700'
                      : 'bg-slate-100 text-slate-600',
                ].join(' ')}
              >
                {done ? <Check className="size-3" /> : number}
              </span>
              <span className="truncate text-xs font-semibold">{stage.theme}</span>
            </div>
            <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
              {isNext && (
                <span className="rounded-full bg-primary px-1.5 py-px font-medium text-primary-foreground">
                  つぎはここ
                </span>
              )}
              <span className="flex items-center gap-0.5" title="このステージの観測レベル">
                <Eye className="size-3 text-sky-500" /> Lv{stage.observationLevel}
              </span>
              {total > 0 && (
                <span
                  className={`flex items-center gap-0.5 ${stars >= total ? 'text-amber-500' : ''}`}
                  title="エクストラ目標"
                >
                  <Star className="size-3" /> {stars}/{total}
                </span>
              )}
              {best != null && (
                <span className="tabular-nums" title="最速クリア記録">
                  ⏱{best.toFixed(2)}s
                </span>
              )}
            </div>
          </button>
        )
      })}
    </div>
  )
}
