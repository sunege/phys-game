import { useEffect, useRef, useState } from 'react'
import { Lock } from 'lucide-react'
import type { StageData } from '@/stages'
import type { ArcConnection, Vec2 } from '@/engine'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { EditorCanvas, type PendingPulley } from '@/editor/EditorCanvas'
import { BodyInspector } from '@/editor/BodyInspector'
import { MetaForm } from '@/editor/MetaForm'
import { Select } from '@/editor/fields'
import {
  buildEditorInspect,
  commitInspectEdit,
  type EditorInspectTarget,
} from '@/editor/inspect-rows'
import type { InspectState } from '@/components/InspectPanel'
import { objectCost, useObjectUnlocked, type SandboxObjectKey } from '@/state/objects'
import {
  collectIds,
  connectArcEndpoint,
  deleteBall,
  insertRopePulley,
  newArc,
  newAttractor,
  newBall,
  newBreakWall,
  newCharge,
  newField,
  newFluid,
  newGoal,
  newHazard,
  newPolygon,
  newRod,
  newRope,
  newSlope,
  newSpring,
  newWall,
  newWaypoint,
  resolveArcConnections,
  type Selection,
  type StageDoc,
} from '@/editor/doc'

const SNAPS = [
  { value: 0, label: 'スナップ なし' },
  { value: 0.25, label: 'スナップ 0.25' },
  { value: 0.5, label: 'スナップ 0.5' },
  { value: 1, label: 'スナップ 1' },
]

interface Props {
  /** The editor document handle (held by the play screen so it survives the
   *  編集 ⇄ 実験 toggle). */
  stageDoc: StageDoc
  selection: Selection
  setSelection: (s: Selection) => void
  snap: number
  setSnap: (n: number) => void
}

/**
 * One "add object" toolbar button, gated by progression. Basic objects are
 * always available; the rest are coin-shop products (`object-*`), so a locked
 * one renders as a disabled 🔒+price chip routing the player to the shop. Object
 * placement is the only progression-gated authoring action (running an existing
 * scene is never gated).
 */
function AddButton({
  objKey,
  label,
  onAdd,
  active,
}: {
  objKey: SandboxObjectKey
  label: string
  onAdd: () => void
  /** Armed-tool highlight (e.g. the polygon tool, which toggles rather than adds once). */
  active?: boolean
}) {
  const unlocked = useObjectUnlocked(objKey)
  if (!unlocked) {
    return (
      <Button
        size="sm"
        variant="outline"
        disabled
        className="opacity-60"
        title={`ショップで解放（${objectCost(objKey)}コイン）`}
      >
        <Lock className="size-3" /> {label}
      </Button>
    )
  }
  return (
    <Button size="sm" variant={active ? 'default' : 'secondary'} onClick={onAdd}>
      {label}
    </Button>
  )
}

/**
 * In-game stage editor for sandbox mode. Reuses the dev editor's canvas,
 * body factories, and inspector so the player can add / move / resize / delete
 * bodies and tweak their parameters, then switch to 実験 (handled by the play
 * screen) to run the scene. Editing-only — running is a separate mode.
 */
export function SandboxEditor({ stageDoc, selection, setSelection, snap, setSnap }: Props) {
  const { doc, setDoc, replaceDoc, undo, redo, canUndo, canRedo } = stageDoc
  // When armed, the next canvas click on a rope adds a pulley of this kind.
  const [pendingPulley, setPendingPulley] = useState<PendingPulley>(null)
  // When armed, the next canvas click attaches this arc end to a wall/slope.
  const [pendingConnect, setPendingConnect] = useState<{ end: 'a' | 'b' } | null>(null)
  const [connectError, setConnectError] = useState<string | null>(null)
  // When armed, canvas clicks place polygon vertices (close on the first vertex).
  const [polygonTool, setPolygonTool] = useState(false)
  // Right-click inspect/edit popover target + where to open it (canvas pixels).
  const [inspect, setInspect] = useState<
    { target: EditorInspectTarget; x: number; y: number; flip: boolean; rectH: number } | null
  >(null)
  // Right-aside tab: inspect the selected body vs. edit stage-wide settings.
  const [tab, setTab] = useState<'body' | 'meta'>('body')

  // Commit an inspector edit, re-solving any arc tangent connections it affects.
  const commit = (next: StageData) => setDoc(resolveArcConnections(next))
  // Right-click popover edits share that commit but coalesce a press-and-hold into a
  // single undo step (first edit = checkpoint, the rest replace it).
  const commitInspect = (next: StageData) =>
    commitInspectEdit(setDoc, replaceDoc, resolveArcConnections(next))
  const inspectState: InspectState | null = inspect
    ? (() => {
        const built = buildEditorInspect(doc, inspect.target, commitInspect)
        return built
          ? { ...built, stageId: doc.id ?? 0, x: inspect.x, y: inspect.y, flip: inspect.flip, rectH: inspect.rectH }
          : null
      })()
    : null
  // Arm the canvas to pick a tangent anchor for the selected arc's end.
  const armConnect = (end: 'a' | 'b') => {
    setConnectError(null)
    setPendingPulley(null)
    setPendingConnect({ end })
  }
  // A wall/slope anchor was clicked: attach the armed arc end, or report that the
  // resulting geometry is impossible.
  const pickConnect = (conn: ArcConnection) => {
    const pc = pendingConnect
    setPendingConnect(null)
    if (!pc || selection?.kind !== 'static') return
    const result = connectArcEndpoint(doc, selection.index, pc.end, conn)
    if (!result) {
      setConnectError('接続できません（幾何的に解なし）')
      window.setTimeout(() => setConnectError(null), 2500)
      return
    }
    setDoc(result)
  }

  // Select a body and jump to its inspector tab, so a freshly added or clicked
  // body is visible even when the ステージ設定 tab is open. (null clears the
  // selection without changing tabs.)
  const select = (s: Selection) => {
    setSelection(s)
    if (s) setTab('body')
  }

  const addStatic = (body: StageData['statics'][number]) => {
    setDoc({ ...doc, statics: [...doc.statics, body] })
    select({ kind: 'static', index: doc.statics.length })
  }
  const addBallBody = () => {
    setDoc({ ...doc, balls: [...doc.balls, newBall(doc.camera.center, collectIds(doc))] })
    select({ kind: 'ball', index: doc.balls.length })
  }
  const addSpring = () => {
    const springs = doc.springs ?? []
    setDoc({ ...doc, springs: [...springs, newSpring(doc, collectIds(doc))] })
    select({ kind: 'spring', index: springs.length })
  }
  const addRope = () => {
    const ropes = doc.ropes ?? []
    setDoc({ ...doc, ropes: [...ropes, newRope(doc, collectIds(doc))] })
    select({ kind: 'rope', index: ropes.length })
  }
  const addRod = () => {
    const ropes = doc.ropes ?? []
    setDoc({ ...doc, ropes: [...ropes, newRod(doc, collectIds(doc))] })
    select({ kind: 'rope', index: ropes.length })
  }
  // Arm the polygon tool (canvas collects clicked vertices, closing on the first).
  // Clears the other armed tools so gestures don't conflict.
  const armPolygon = () => {
    setPendingPulley(null)
    setPendingConnect(null)
    setPolygonTool((p) => !p)
  }
  // A polygon outline was closed on the canvas: add it as a movable convex body.
  const addPolygon = (worldVerts: Vec2[]) => {
    setDoc({ ...doc, balls: [...doc.balls, newPolygon(worldVerts, collectIds(doc))] })
    select({ kind: 'ball', index: doc.balls.length })
    setPolygonTool(false)
  }
  // Pulley tool: a rope was clicked. A fixed pulley drops a point on the path; a
  // movable pulley spawns a new ball (the load) and routes the rope over it (2:1
  // advantage). Insert at the clicked segment so path order matches the drawing.
  const placePulley = (ropeIndex: number, seg: number, point: Vec2) => {
    const ropes = (doc.ropes ?? []).slice()
    const r = ropes[ropeIndex]
    if (!r) {
      setPendingPulley(null)
      return
    }
    if (pendingPulley === 'movable') {
      const ball = newBall(point, collectIds(doc))
      const balls = [...doc.balls, ball]
      ropes[ropeIndex] = insertRopePulley(r, seg, { body: ball.id ?? `ball${balls.length - 1}` })
      setDoc({ ...doc, balls, ropes })
      select({ kind: 'ball', index: balls.length - 1 })
    } else {
      ropes[ropeIndex] = insertRopePulley(r, seg, point)
      setDoc({ ...doc, ropes })
      select({ kind: 'rope', index: ropeIndex })
    }
    setPendingPulley(null)
  }

  const deleteSelected = () => {
    if (!selection) return
    if (selection.kind === 'ball') {
      if (doc.balls.length <= 1) return // a stage needs at least one ball
      setDoc(deleteBall(doc, selection.index))
    } else if (selection.kind === 'spring') {
      setDoc({ ...doc, springs: (doc.springs ?? []).filter((_, i) => i !== selection.index) })
    } else if (selection.kind === 'rope') {
      setDoc({ ...doc, ropes: (doc.ropes ?? []).filter((_, i) => i !== selection.index) })
    } else {
      setDoc({ ...doc, statics: doc.statics.filter((_, i) => i !== selection.index) })
    }
    setSelection(null)
    setInspect(null)
  }

  // Keyboard shortcuts (undo/redo/delete/cancel) — active only while the editor is mounted.
  const cancelPending = () => {
    setPendingPulley(null)
    setPendingConnect(null)
    setPolygonTool(false)
  }
  const handlers = useRef({ undo, redo, deleteSelected, cancelPending })
  useEffect(() => {
    handlers.current = { undo, redo, deleteSelected, cancelPending }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        if (typing) return
        e.preventDefault()
        if (e.shiftKey) handlers.current.redo()
        else handlers.current.undo()
      } else if (!typing && (e.key === 'Delete' || e.key === 'Backspace')) {
        e.preventDefault()
        handlers.current.deleteSelected()
      } else if (!typing && e.key === 'Escape') {
        handlers.current.cancelPending()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const ids = () => collectIds(doc)
  // Pulleys ride on ropes; their own shop product gates the 定滑車/動滑車 tools.
  const pulleyUnlocked = useObjectUnlocked('pulley')

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-2">
        <Button size="sm" variant="outline" onClick={undo} disabled={!canUndo}>
          元に戻す
        </Button>
        <Button size="sm" variant="outline" onClick={redo} disabled={!canRedo}>
          やり直し
        </Button>
        <span className="mx-1 h-5 w-px bg-border" />
        <span className="text-xs text-muted-foreground">追加:</span>
        <AddButton objKey="wall" label="壁" onAdd={() => addStatic(newWall(doc.camera.center, ids()))} />
        <AddButton objKey="slope" label="斜面" onAdd={() => addStatic(newSlope(doc.camera.center, ids()))} />
        <AddButton objKey="arc" label="円弧" onAdd={() => addStatic(newArc(doc.camera.center, ids()))} />
        <AddButton objKey="goal" label="ゴール" onAdd={() => addStatic(newGoal(doc.camera.center, ids()))} />
        <AddButton objKey="hazard" label="ハザード" onAdd={() => addStatic(newHazard(doc.camera.center, ids()))} />
        <AddButton objKey="waypoint" label="ウェイポイント" onAdd={() => addStatic(newWaypoint(doc.camera.center, ids()))} />
        <AddButton objKey="breakwall" label="壊れ壁" onAdd={() => addStatic(newBreakWall(doc.camera.center, ids()))} />
        <AddButton objKey="attractor" label="アトラクタ" onAdd={() => addStatic(newAttractor(doc.camera.center, ids()))} />
        <AddButton objKey="fluid" label="流体" onAdd={() => addStatic(newFluid(doc.camera.center, ids()))} />
        <AddButton objKey="charge" label="電荷" onAdd={() => addStatic(newCharge(doc.camera.center, ids()))} />
        <AddButton objKey="field" label="場(電磁)" onAdd={() => addStatic(newField(doc.camera.center, ids()))} />
        <AddButton objKey="ball" label="ボール" onAdd={addBallBody} />
        <AddButton objKey="polygon" label="多角形" onAdd={armPolygon} active={polygonTool} />
        <AddButton objKey="spring" label="バネ" onAdd={addSpring} />
        <AddButton objKey="rope" label="ロープ" onAdd={addRope} />
        <AddButton objKey="rod" label="棒" onAdd={addRod} />
        <span className="mx-1 h-5 w-px bg-border" />
        <span className="text-xs text-muted-foreground">滑車:</span>
        <Button
          size="sm"
          variant={pendingPulley === 'fixed' ? 'default' : 'secondary'}
          onClick={() => setPendingPulley((p) => (p === 'fixed' ? null : 'fixed'))}
          disabled={!doc.ropes?.length || !pulleyUnlocked}
          title={
            pulleyUnlocked
              ? 'ロープ上をクリックして定滑車を追加'
              : `ショップで解放（${objectCost('pulley')}コイン）`
          }
        >
          {pulleyUnlocked ? null : <Lock className="size-3" />} 定滑車
        </Button>
        <Button
          size="sm"
          variant={pendingPulley === 'movable' ? 'default' : 'secondary'}
          onClick={() => setPendingPulley((p) => (p === 'movable' ? null : 'movable'))}
          disabled={!doc.ropes?.length || !pulleyUnlocked}
          title={
            pulleyUnlocked
              ? 'ロープ上をクリックして動滑車（=荷重ボール）を追加'
              : `ショップで解放（${objectCost('pulley')}コイン）`
          }
        >
          {pulleyUnlocked ? null : <Lock className="size-3" />} 動滑車
        </Button>
        <span className="mx-1 h-5 w-px bg-border" />
        <Select value={snap} options={SNAPS} onChange={setSnap} />
        <Button
          size="sm"
          variant="outline"
          onClick={deleteSelected}
          disabled={!selection}
          className="ml-auto"
        >
          削除
        </Button>
      </div>

      <div className="flex min-h-0 flex-1 gap-3">
        <div className="relative min-h-0 flex-1">
          <EditorCanvas
            doc={doc}
            selection={selection}
            snap={snap}
            testing={false}
            pendingPulley={pendingPulley}
            pendingConnect={pendingConnect}
            polygonTool={polygonTool}
            onAddPolygon={addPolygon}
            onSelect={select}
            onChange={(next, history) => (history ? setDoc(next) : replaceDoc(next))}
            onPlacePulley={placePulley}
            onCancelPulley={() => setPendingPulley(null)}
            onPickConnect={pickConnect}
            onCancelConnect={() => setPendingConnect(null)}
            inspect={inspectState}
            onInspect={(target, anchor) => setInspect({ target, ...anchor })}
            onCloseInspect={() => setInspect(null)}
          />
          {pendingPulley && (
            <div className="pointer-events-none absolute inset-x-0 top-4 flex justify-center">
              <div className="rounded-md bg-indigo-600/90 px-3 py-1 text-xs font-medium text-white shadow">
                {pendingPulley === 'fixed' ? '定滑車' : '動滑車'}を追加: ロープ上をクリック（Esc でキャンセル）
              </div>
            </div>
          )}
          {pendingConnect && (
            <div className="pointer-events-none absolute inset-x-0 top-4 flex justify-center">
              <div className="rounded-md bg-emerald-600/90 px-3 py-1 text-xs font-medium text-white shadow">
                端点{pendingConnect.end === 'a' ? 'A' : 'B'}を接続: 壁の角/斜面の端点（ピン）かエッジ（スライド）をクリック（Esc でキャンセル）
              </div>
            </div>
          )}
          {connectError && (
            <div className="pointer-events-none absolute inset-x-0 top-4 flex justify-center">
              <div className="rounded-md bg-red-600/90 px-3 py-1 text-xs font-medium text-white shadow">
                {connectError}
              </div>
            </div>
          )}
          {polygonTool && (
            <div className="pointer-events-none absolute inset-x-0 top-4 flex justify-center">
              <div className="rounded-md bg-indigo-600/90 px-3 py-1 text-xs font-medium text-white shadow">
                多角形を作図: 頂点をクリックで配置 →（3点以上で）最初の頂点をクリックして閉じる（Esc でキャンセル）
              </div>
            </div>
          )}
        </div>
        <aside className="w-96 shrink-0 overflow-y-auto">
          <Card>
            <CardContent className="p-3">
              <div className="mb-3 grid grid-cols-2 gap-1">
                <Button
                  size="sm"
                  variant={tab === 'body' ? 'default' : 'outline'}
                  onClick={() => setTab('body')}
                >
                  選択中の物体
                </Button>
                <Button
                  size="sm"
                  variant={tab === 'meta' ? 'default' : 'outline'}
                  onClick={() => setTab('meta')}
                >
                  ステージ設定
                </Button>
              </div>
              {tab === 'body' ? (
                <BodyInspector
                  doc={doc}
                  selection={selection}
                  onChange={commit}
                  onDelete={deleteSelected}
                  onArmConnect={armConnect}
                />
              ) : (
                <MetaForm doc={doc} onChange={setDoc} scope="sandbox" />
              )}
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  )
}
