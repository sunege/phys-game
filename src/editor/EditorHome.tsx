import { useEffect, useState } from 'react'
import { mainStageIds, type StageData } from '@/stages'
import { Button } from '@/components/ui/button'
import { pe, type Health } from './peClient'
import { loadStageDatas, swapDisplayOrder } from './stageData'
import { OBS_LABELS, LEVER_LABELS } from './labels'

function rewardText(s: StageData): string {
  const r = s.reward
  if (!r) return ''
  const bits: string[] = []
  if (r.observationLevel) bits.push(`観測Lv→${r.observationLevel}（${OBS_LABELS[r.observationLevel] ?? ''}）`)
  return bits.join('  ')
}

/**
 * Editor landing: a game-like grid of all registered stages. Clicking a card opens
 * it in the editor; "＋ 新規ステージ" starts a blank one. Reads the on-disk
 * `StageData` directly (HMR-synced), so saving via `pe` refreshes it.
 */
export function EditorHome({
  onOpen,
  onNew,
  onInsertBefore,
  onDashboard,
  onStore,
}: {
  onOpen: (data: StageData) => void
  onNew: () => void
  onInsertBefore: (before: StageData) => void
  onDashboard: () => void
  onStore: () => void
}) {
  const stages = loadStageDatas()
  // 1-based display position per stage id (stages is already `displayOrder`-ed),
  // used to label prerequisite options as "N. title" instead of the stable id.
  const ordinalOf = new Map(stages.map((s, i) => [s.id, i + 1]))
  // "Main" stages gate progression (a prerequisite for another stage); the rest are
  // "sub" side stages. Colour-coded per card so the chain is readable at a glance,
  // and recomputed live as 🔗 前提 edits `requires`.
  const mainIds = mainStageIds(stages.map((s) => ({ id: s.id ?? 0, requires: s.requires })))
  const [health, setHealth] = useState<Health | null>(null)
  useEffect(() => {
    pe.health().then(setHealth).catch(() => setHealth({ ok: false }))
  }, [])

  // Delete flow: 🗑 toggles delete mode → clicking a card opens a confirmation
  // modal → confirm runs `pe delete` (removes the file and heals the requires
  // chain). HMR refreshes the grid once the file is gone.
  const [deleteMode, setDeleteMode] = useState(false)
  const [confirm, setConfirm] = useState<StageData | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  // Successors that point at the stage under the cursor; on delete they re-point
  // to its prerequisite (shown in the confirmation so the consequence is clear).
  const successorsOf = (s: StageData) => stages.filter((x) => x.requires === s.id)
  const doDelete = async (s: StageData) => {
    setBusy(true)
    const res = await pe.delete(s.id ?? 0)
    setBusy(false)
    setConfirm(null)
    if (!res.ok) {
      setMsg({ ok: false, text: `削除できません: ${(res.errors ?? [res.hint ?? '失敗']).join(' / ')}` })
      return
    }
    const tail = res.repointed?.length
      ? `（${res.repointed.map((id) => `S${id}`).join('・')} の前提を ${
          res.requires == null ? 'ルート化' : `S${res.requires}`
        }）`
      : ''
    setMsg({ ok: true, text: `✓ S${res.id} を削除${tail}` })
    setDeleteMode(false)
  }

  // Reorder flow: ↕ toggles reorder mode → each card shows ↑/↓ that swap it with
  // its display neighbour. Display order lives in `order` (decoupled from gating),
  // so a swap only rewrites the `order` of the 2 affected stages and saves each
  // via `pe` — prerequisites (`requires`) are left untouched.
  const [reorderMode, setReorderMode] = useState(false)
  const doMove = async (i: number) => {
    const changes = swapDisplayOrder(stages, i)
    if (changes.length === 0 || busy) return
    setBusy(true)
    for (const c of changes) {
      const res = await pe.save(c)
      if (!res.ok) {
        setBusy(false)
        setMsg({
          ok: false,
          text: `並べ替え失敗: ${(res.errors ?? [res.hint ?? '失敗']).join(' / ')}`,
        })
        return
      }
    }
    setBusy(false)
    setMsg({ ok: true, text: `✓ S${stages[i].id} と S${stages[i + 1].id} を入れ替え` })
  }

  // Prerequisite flow: 🔗 toggles prereq mode → each card shows a dropdown to pick
  // its prerequisite stage (or なし=root). This sets `requires` directly, so one
  // stage can gate several (a branch) and any stage can become a root — without
  // the old swap-based linearisation. Display position is unaffected (that's
  // `order`). Saves the single edited stage via `pe`.
  const [prereqMode, setPrereqMode] = useState(false)
  const doSetRequires = async (s: StageData, requires: number | undefined) => {
    if ((s.requires ?? null) === (requires ?? null) || busy) return
    setBusy(true)
    const res = await pe.save({ ...s, requires })
    setBusy(false)
    if (!res.ok) {
      setMsg({ ok: false, text: `前提の更新に失敗: ${(res.errors ?? [res.hint ?? '失敗']).join(' / ')}` })
      return
    }
    setMsg({
      ok: true,
      text: requires == null ? `✓ S${s.id} をルート化（前提なし）` : `✓ S${s.id} の前提を S${requires} に設定`,
    })
  }

  const banner =
    health && !health.ok
      ? 'python3 / tools/.venv が見つかりません。tools/README.md のセットアップを実行してください（保存・ダッシュボードが無効）。'
      : health && health.viteNode === false
        ? 'vite-node が不在です。リポジトリで `npm install` を実行してください（保存・可解性が無効）。'
        : health && health.rich === false
          ? 'rich 未インストール: ダッシュボードはプレーン表示になります（tools/.venv 推奨）。'
          : null

  return (
    <div className="flex h-screen flex-col bg-muted/20">
      <header className="flex items-center gap-2 border-b bg-background px-4 py-3">
        <span className="text-base font-semibold">ステージエディタ</span>
        <span className="text-xs text-muted-foreground">{stages.length} 枚</span>
        {/* Legend for the per-card メイン/サブ colour coding (left accent stripe). */}
        <span className="flex items-center gap-2 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1" title="ほかのステージの前提＝進行ルート上">
            <span className="size-2 rounded-full bg-indigo-400" />メイン（進行ルート）
          </span>
          <span className="flex items-center gap-1" title="ほかの前提ではないわき道ステージ">
            <span className="size-2 rounded-full bg-slate-300" />サブ（わき道）
          </span>
        </span>
        {msg && (
          <span className={`ml-2 text-xs ${msg.ok ? 'text-emerald-600' : 'text-destructive'}`}>
            {msg.text}
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            className={reorderMode ? 'border-primary text-primary hover:bg-primary/10' : ''}
            onClick={() => {
              setMsg(null)
              setDeleteMode(false)
              setPrereqMode(false)
              setConfirm(null)
              setReorderMode((r) => !r)
            }}
            disabled={deleteMode || prereqMode}
            title="↑↓ で前後のステージと表示順を入れ替える（前提は変わりません）"
          >
            {reorderMode ? '✕ 並べ替えをやめる' : '↕ 並べ替え'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className={prereqMode ? 'border-primary text-primary hover:bg-primary/10' : ''}
            onClick={() => {
              setMsg(null)
              setReorderMode(false)
              setDeleteMode(false)
              setConfirm(null)
              setPrereqMode((p) => !p)
            }}
            disabled={deleteMode || reorderMode}
            title="各ステージの前提（解放に必要なステージ）を選ぶ。1つの前提で複数を解放したり、前提なし（ルート）にもできます"
          >
            {prereqMode ? '✕ 前提設定をやめる' : '🔗 前提'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className={deleteMode ? 'border-destructive text-destructive hover:bg-destructive/10' : ''}
            onClick={() => {
              setMsg(null)
              setReorderMode(false)
              setPrereqMode(false)
              setDeleteMode((d) => !d)
              setConfirm(null)
            }}
            disabled={reorderMode || prereqMode}
            title="削除するステージを選んで消す"
          >
            {deleteMode ? '✕ 削除をやめる' : '🗑 削除'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={onDashboard}
            disabled={deleteMode || reorderMode || prereqMode}
          >
            📊 ダッシュボード
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={onStore}
            disabled={deleteMode || reorderMode || prereqMode}
          >
            🛒 ストア編集
          </Button>
        </div>
      </header>

      {banner && (
        <div className="border-b bg-amber-100 px-4 py-2 text-xs text-amber-900">{banner}</div>
      )}

      {deleteMode && (
        <div className="border-b bg-destructive/10 px-4 py-2 text-xs text-destructive">
          削除するステージのカードをクリックしてください（確認画面が出ます）。
        </div>
      )}

      {reorderMode && (
        <div className="border-b bg-primary/10 px-4 py-2 text-xs text-primary">
          各カードの ↑ / ↓ で前後のステージと表示順を入れ替えます（マップでの並びだけが変わり、
          前提＝解放条件は変わりません）。前提を変えたいときは「🔗 前提」を使ってください。
        </div>
      )}

      {prereqMode && (
        <div className="border-b bg-primary/10 px-4 py-2 text-xs text-primary">
          各カードのプルダウンで前提（解放に必要なステージ）を選びます。同じ前提を複数ステージに
          設定すれば 1 つのクリアで複数が解放され、難しいステージを飛ばせます。「なし（ルート）」は
          最初から遊べるステージです。⚠️ 報酬・観測Lv を配る前提を外すと下流が能力を得られなくなる場合があります。
        </div>
      )}

      <div className="grid flex-1 grid-cols-[repeat(auto-fill,minmax(220px,1fr))] content-start gap-3 overflow-y-auto p-4">
        {stages.map((s, i) => {
          const isMain = mainIds.has(s.id ?? 0)
          return (
          <div key={s.id} className="relative">
            {/* Insert affordance in the left gutter: a faint dashed line that reveals
                a ＋ on hover. Clicking splices a new stage in *before* this card
                (between it and its prerequisite in the requires chain). Hidden while
                deleting so the gutter doesn't compete with the delete target. */}
            {!deleteMode && !reorderMode && !prereqMode && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onInsertBefore(s)
                }}
                title={
                  i === 0
                    ? 'いちばん前に新しいステージを挿入'
                    : `S${stages[i - 1].id} と S${s.id} の間に新しいステージを挿入`
                }
                className="group/ins absolute -left-2.5 top-0 bottom-0 z-10 flex w-5 items-center justify-center"
              >
                <span className="h-full w-px border-l border-dashed border-muted-foreground/30 transition group-hover/ins:border-primary" />
                <span className="absolute flex size-5 items-center justify-center rounded-full border bg-background text-xs text-muted-foreground opacity-0 shadow-sm transition group-hover/ins:border-primary group-hover/ins:text-primary group-hover/ins:opacity-100">
                  ＋
                </span>
              </button>
            )}
            <button
              onClick={() => {
                if (reorderMode || prereqMode) return
                if (deleteMode) setConfirm(s)
                else onOpen(s)
              }}
              className={`flex w-full flex-col gap-1.5 rounded-lg border border-l-4 bg-card p-3 text-left shadow-sm transition ${
                isMain ? 'border-l-indigo-400' : 'border-l-slate-300'
              } ${
                reorderMode
                  ? 'cursor-default pr-9'
                  : prereqMode
                    ? 'cursor-default'
                    : deleteMode
                      ? 'hover:border-destructive hover:bg-destructive/5 hover:shadow-md'
                      : 'hover:border-primary hover:shadow-md'
              }`}
            >
              <div className="flex items-baseline gap-2">
                {/* Stage number = its map position (1-based displayOrder), matching
                    what the player sees. The stable file id is shown faintly after,
                    only as the JSON-file reference (stageN.json). */}
                <span className="text-xs font-semibold text-primary">
                  Stage {ordinalOf.get(s.id)}
                </span>
                <span className="font-semibold">{s.title || '（無題）'}</span>
                <span className="ml-auto font-mono text-[10px] text-muted-foreground/60">
                  id {s.id}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
                {/* メイン = a prerequisite for another stage; サブ = side stage. */}
                <span
                  className={`flex items-center gap-1 rounded px-1.5 py-0.5 font-medium ${
                    isMain ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  <span
                    className={`size-1.5 rounded-full ${isMain ? 'bg-indigo-500' : 'bg-slate-400'}`}
                  />
                  {isMain ? 'メイン' : 'サブ'}
                </span>
                <span className="rounded bg-muted px-1.5 py-0.5">観Lv{s.observationLevel ?? 1}</span>
                {s.requires != null && (
                  <span className="rounded bg-muted px-1.5 py-0.5">
                    前提 Stage {ordinalOf.get(s.requires) ?? `id${s.requires}`}
                  </span>
                )}
                {(s.extraGoals?.length ?? 0) > 0 && (
                  <span className="rounded bg-muted px-1.5 py-0.5">★{s.extraGoals!.length}</span>
                )}
              </div>
              {/* Clear-required levers: the editables checked as "必須" for this
                  stage (StageData.requiredEditables). Surfaced so the author can see
                  at a glance which levers the intended solution depends on. */}
              {(s.requiredEditables?.length ?? 0) > 0 && (
                <div className="flex flex-wrap items-center gap-1 text-[11px]">
                  <span className="text-muted-foreground">必須レバー:</span>
                  {s.requiredEditables!.map((k) => (
                    <span
                      key={k}
                      className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-900"
                    >
                      {LEVER_LABELS[k] ?? k}
                    </span>
                  ))}
                </div>
              )}
              {rewardText(s) && <div className="text-[11px] text-emerald-600">{rewardText(s)}</div>}
            </button>
            {/* Reorder controls: swap this card's display position with its
                neighbour by rewriting `order` (gating untouched). ↑ swaps with the
                previous card, ↓ with the next. Stacked in the right gutter. */}
            {reorderMode && (
              <div className="absolute right-1 top-1/2 z-10 flex -translate-y-1/2 flex-col gap-0.5">
                <button
                  type="button"
                  disabled={i === 0 || busy}
                  onClick={(e) => {
                    e.stopPropagation()
                    doMove(i - 1)
                  }}
                  title="1つ前のステージと入れ替え"
                  className="flex size-6 items-center justify-center rounded border bg-background text-xs shadow-sm transition hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-30"
                >
                  ↑
                </button>
                <button
                  type="button"
                  disabled={i === stages.length - 1 || busy}
                  onClick={(e) => {
                    e.stopPropagation()
                    doMove(i)
                  }}
                  title="1つ後のステージと入れ替え"
                  className="flex size-6 items-center justify-center rounded border bg-background text-xs shadow-sm transition hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-30"
                >
                  ↓
                </button>
              </div>
            )}
            {/* Prerequisite picker: set this stage's `requires` directly. Lets one
                stage gate several (pick the same prereq on each) and lets any
                stage become a root. Display position is unaffected (that's order). */}
            {prereqMode && (
              <div className="absolute inset-x-1 bottom-1 z-10 flex items-center gap-1 rounded bg-background/95 px-1 py-1 text-[11px] shadow-sm">
                <span className="text-muted-foreground">前提</span>
                <select
                  value={s.requires ?? ''}
                  disabled={busy}
                  onChange={(e) =>
                    doSetRequires(s, e.target.value === '' ? undefined : Number(e.target.value))
                  }
                  className="min-w-0 flex-1 rounded border bg-background px-1 py-0.5"
                >
                  <option value="">なし（ルート）</option>
                  {stages
                    .filter((o) => o.id !== s.id)
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        {ordinalOf.get(o.id)}. {o.title || `S${o.id}`}
                      </option>
                    ))}
                </select>
              </div>
            )}
          </div>
          )
        })}

        {!deleteMode && !reorderMode && !prereqMode && (
          <button
            onClick={onNew}
            title="チェーンに繋がらない空のステージを作成（前提は後で設定）"
            className="flex min-h-24 items-center justify-center rounded-lg border-2 border-dashed text-sm text-muted-foreground transition hover:border-primary hover:text-primary"
          >
            ＋ 新規ステージ
          </button>
        )}
      </div>

      {confirm && (
        <ConfirmDelete
          stage={confirm}
          successors={successorsOf(confirm)}
          busy={busy}
          onCancel={() => setConfirm(null)}
          onConfirm={() => doDelete(confirm)}
        />
      )}
    </div>
  )
}

/** Confirmation screen for deleting a stage. Spells out the chain consequence:
 *  which successors get re-pointed (and to what), plus a caution if the stage
 *  hands out a reward the rest of the chain may depend on. */
function ConfirmDelete({
  stage,
  successors,
  busy,
  onCancel,
  onConfirm,
}: {
  stage: StageData
  successors: StageData[]
  busy: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  const tail = stage.requires == null ? 'ルート化（前提なし）' : `S${stage.requires}`
  const grantsReward = stage.reward?.observationLevel != null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-md rounded-lg border bg-background p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-base font-semibold text-destructive">ステージを削除しますか？</h2>
        <p className="mt-2 text-sm">
          <span className="font-mono text-xs text-muted-foreground">S{stage.id}</span>{' '}
          <span className="font-semibold">{stage.title || '（無題）'}</span> を削除します。
          <span className="text-muted-foreground">この操作は取り消せません。</span>
        </p>

        {successors.length > 0 ? (
          <p className="mt-3 rounded bg-muted/60 p-2 text-xs text-muted-foreground">
            このステージを前提にしている{' '}
            <span className="font-medium text-foreground">
              {successors.map((s) => `S${s.id}`).join('・')}
            </span>{' '}
            の前提を <span className="font-medium text-foreground">{tail}</span>{' '}
            に繋ぎ直してチェーンを保ちます。
          </p>
        ) : (
          <p className="mt-3 rounded bg-muted/60 p-2 text-xs text-muted-foreground">
            このステージを前提にしている後続はありません。
          </p>
        )}

        {grantsReward && (
          <p className="mt-2 rounded bg-amber-100 p-2 text-xs text-amber-900">
            ⚠️ このステージは報酬（観測Lv / レバー解放）を持ちます。削除すると下流のステージが
            その能力を得られなくなる場合があります（必要なら報酬を別ステージへ移してください）。
          </p>
        )}

        <div className="mt-4 flex justify-end gap-2">
          <Button size="sm" variant="outline" onClick={onCancel} disabled={busy}>
            キャンセル
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="border-destructive bg-destructive/10 text-destructive hover:bg-destructive/20"
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? '削除中…' : '削除する'}
          </Button>
        </div>
      </div>
    </div>
  )
}
