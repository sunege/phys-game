import { useEffect, useRef, useState } from 'react'
import { validateStageData, type StageData } from '@/stages'
import { useGame } from '@/state/store'
import { useProgress } from '@/state/progress'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { ExperimentView } from '@/components/ExperimentView'
import { EditorCanvas } from './EditorCanvas'
import { MetaForm } from './MetaForm'
import { BodyInspector } from './BodyInspector'
import { ExtraGoalEditor } from './ExtraGoalEditor'
import { ExportPanel } from './ExportPanel'
import { SolverPanel } from './SolverPanel'
import { Select } from './fields'
import { EditorHome } from './EditorHome'
import { DashboardView } from './DashboardView'
import { StoreEditor } from './StoreEditor'
import { pe } from './peClient'
import { loadStageDatas, orderForAppend, orderForInsertBefore } from './stageData'
import type { SolveExample } from './solver'
import {
  collectIds,
  connectArcEndpoint,
  deleteBall,
  emptyStage,
  insertRopePulley,
  newArc,
  newAttractor,
  newBall,
  newBreakWall,
  newCharge,
  newConstantForce,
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
  useStageDoc,
  type Selection,
} from './doc'
import type { PendingPulley } from './EditorCanvas'
import { buildEditorInspect, commitInspectEdit, type EditorInspectTarget } from './inspect-rows'
import type { InspectState } from '@/components/InspectPanel'
import type { ArcConnection, Vec2 } from '@/engine'
import type { Protractor } from '@/render/overlays'

const SNAPS = [
  { value: 0, label: 'スナップ なし' },
  { value: 0.25, label: 'スナップ 0.25' },
  { value: 0.5, label: 'スナップ 0.5' },
  { value: 1, label: 'スナップ 1' },
]


/**
 * Dev-only stage editor (Phase 2). Drag bodies/handles on the canvas, fill the
 * inspector, ▶ test-run with the real engine, and export `StageData` JSON to
 * drop into `src/stages/data/`. Not part of the production bundle.
 */
export function EditorApp() {
  const { doc, setDoc, replaceDoc, resetDoc, undo, redo, canUndo, canRedo } = useStageDoc(emptyStage())
  // Top-level screen: game-like stage grid (home) → editor (edit) / dashboard / store.
  const [view, setView] = useState<'home' | 'edit' | 'dashboard' | 'store'>('home')
  const [saveMsg, setSaveMsg] = useState<{ ok: boolean; text: string } | null>(null)
  // When editing a stage created via "insert between", remember which existing
  // stage must have its `requires` re-pointed at the new one once it's saved.
  const [pendingInsert, setPendingInsert] = useState<{ successorId: number } | null>(null)
  const [selection, setSelection] = useState<Selection>(null)
  const [snap, setSnap] = useState(0.5)
  const [testing, setTesting] = useState(false)
  const [showTrajectory, setShowTrajectory] = useState(true)
  // When armed, the next canvas click on a rope adds a pulley of this kind.
  const [pendingPulley, setPendingPulley] = useState<PendingPulley>(null)
  // When armed, the next canvas click attaches this arc end to a wall/slope.
  const [pendingConnect, setPendingConnect] = useState<{ end: 'a' | 'b' } | null>(null)
  const [connectError, setConnectError] = useState<string | null>(null)
  // When armed, canvas clicks place polygon vertices (close on the first vertex).
  const [polygonTool, setPolygonTool] = useState(false)
  // Measurement instruments (ruler / protractor). Editor-local, store-independent.
  const [measureTool, setMeasureTool] = useState<'none' | 'ruler' | 'protractor'>('none')
  const [ruler, setRuler] = useState<{ a: Vec2; b: Vec2 } | null>(null)
  const [protractor, setProtractor] = useState<Protractor | null>(null)
  const toggleRuler = () => {
    setMeasureTool((t) => (t === 'ruler' ? 'none' : 'ruler'))
    if (!ruler) {
      const c = doc.camera.center
      const dx = doc.camera.metersWide * 0.15
      setRuler({ a: { x: c.x - dx, y: c.y }, b: { x: c.x + dx, y: c.y } })
    }
  }
  const toggleProtractor = () => {
    setMeasureTool((t) => (t === 'protractor' ? 'none' : 'protractor'))
    if (!protractor) {
      const c = doc.camera.center
      const d = doc.camera.metersWide * 0.15
      setProtractor({ vertex: { x: c.x, y: c.y }, a: { x: c.x + d, y: c.y }, b: { x: c.x, y: c.y + d } })
    }
  }
  // Game-experiment mode: run the edited stage in the actual game screen
  // (charts / overlays / controls / observation tools) instead of the bare
  // in-canvas ▶ テスト実行. It loads the stage into the real game store as a
  // sandbox. The in-game sandbox is progression-gated, but this is a dev-only
  // authoring tool, so we force the full debug unlock (every observation level,
  // editing lever, cap and tool) first — authors always get everything here.
  const [playing, setPlaying] = useState(false)
  const playInGame = () => {
    try {
      validateStageData(doc) // surface authoring errors before the engine sees them
    } catch (err) {
      alert(`このステージはまだ実験できません:\n${(err as Error).message}`)
      return
    }
    setTesting(false)
    setPendingPulley(null)
    setInspect(null)
    useProgress.getState().unlockAllDebug() // dev editor: unlock all abilities for testing
    useGame.getState().loadSharedStage(doc)
    setPlaying(true)
  }

  const addStatic = (body: StageData['statics'][number]) => {
    setDoc({ ...doc, statics: [...doc.statics, body] })
    setSelection({ kind: 'static', index: doc.statics.length })
  }
  const addBallBody = () => {
    setDoc({ ...doc, balls: [...doc.balls, newBall(doc.camera.center, collectIds(doc))] })
    setSelection({ kind: 'ball', index: doc.balls.length })
  }
  // Arm the polygon tool (canvas collects clicked vertices). Clears other armed tools.
  const armPolygon = () => {
    setPendingPulley(null)
    setPendingConnect(null)
    setMeasureTool('none')
    setPolygonTool((p) => !p)
  }
  // A polygon outline was closed on the canvas: add it as a movable convex body.
  const addPolygon = (worldVerts: Vec2[]) => {
    setDoc({ ...doc, balls: [...doc.balls, newPolygon(worldVerts, collectIds(doc))] })
    setSelection({ kind: 'ball', index: doc.balls.length })
    setPolygonTool(false)
  }
  const addSpring = () => {
    const springs = doc.springs ?? []
    setDoc({ ...doc, springs: [...springs, newSpring(doc, collectIds(doc))] })
    setSelection({ kind: 'spring', index: springs.length })
  }
  const addRope = () => {
    const ropes = doc.ropes ?? []
    setDoc({ ...doc, ropes: [...ropes, newRope(doc, collectIds(doc))] })
    setSelection({ kind: 'rope', index: ropes.length })
  }
  const addRod = () => {
    const ropes = doc.ropes ?? []
    setDoc({ ...doc, ropes: [...ropes, newRod(doc, collectIds(doc))] })
    setSelection({ kind: 'rope', index: ropes.length })
  }
  const addConstantForce = () => {
    const cforces = doc.constantForces ?? []
    setDoc({ ...doc, constantForces: [...cforces, newConstantForce(doc, collectIds(doc))] })
    setSelection({ kind: 'constantForce', index: cforces.length })
  }
  // Pulley tool: a rope was clicked at segment `seg`. A *fixed* pulley drops a
  // point on the path; a *movable* pulley spawns a new ball (the load) and routes
  // the rope over it (2:1 mechanical advantage). Insert at `seg` so path order
  // matches where the user clicked.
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
      setSelection({ kind: 'ball', index: balls.length - 1 })
    } else {
      ropes[ropeIndex] = insertRopePulley(r, seg, point)
      setDoc({ ...doc, ropes })
      setSelection({ kind: 'rope', index: ropeIndex })
    }
    setPendingPulley(null)
  }

  // Commit an inspector edit, re-solving any arc tangent connections it affects.
  const commit = (next: StageData) => setDoc(resolveArcConnections(next))

  // Right-click inspect/edit popover: the target body (or `global` field params) and
  // where on the canvas to open it. Built from `doc` each render so its edit closures
  // always patch current data and the right-side detail panel stays in lock-step.
  const [inspect, setInspect] = useState<
    { target: EditorInspectTarget; x: number; y: number; flip: boolean; rectH: number } | null
  >(null)
  // Coalesce a burst of popover nudges (a press-and-hold, or rapid clicks) into one
  // undo step, exactly like a canvas drag: the first edit of a gesture is a history
  // checkpoint (setDoc), the rest replace it (replaceDoc); 500 ms idle ends the
  // gesture. The timer id doubles as the "gesture open" flag.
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

  const deleteSelected = () => {
    if (!selection) return
    if (selection.kind === 'ball') {
      if (doc.balls.length <= 1) return
      setDoc(deleteBall(doc, selection.index))
    } else if (selection.kind === 'spring') {
      setDoc({ ...doc, springs: (doc.springs ?? []).filter((_, i) => i !== selection.index) })
    } else if (selection.kind === 'rope') {
      setDoc({ ...doc, ropes: (doc.ropes ?? []).filter((_, i) => i !== selection.index) })
    } else if (selection.kind === 'constantForce') {
      setDoc({ ...doc, constantForces: (doc.constantForces ?? []).filter((_, i) => i !== selection.index) })
    } else {
      setDoc({ ...doc, statics: doc.statics.filter((_, i) => i !== selection.index) })
    }
    setSelection(null)
    setInspect(null)
  }
  const newStage = () => {
    // Fresh id so a save doesn't clobber an existing stage (emptyStage defaults to 1).
    const all = loadStageDatas()
    const nextId = Math.max(0, ...all.map((s) => s.id ?? 0)) + 1
    // A new stage is a root (no requires); give it an `order` past the end so it
    // lands last on the map instead of being hoisted to the front by chainOrder.
    resetDoc({ ...emptyStage(), id: nextId, order: orderForAppend(all) })
    setPendingInsert(null)
    setSelection(null)
    setInspect(null)
    setTesting(false)
    setSaveMsg(null)
    setView('edit')
  }
  // Place a new stage just *before* `before` on the map (display order only, via
  // `order`). It defaults to the same prerequisite as `before` (a sensible gate
  // the author can change with the 🔗 前提 picker); `before` and other stages keep
  // their own `requires` untouched — no linearising re-link.
  const insertBefore = (before: StageData) => {
    const all = loadStageDatas()
    const nextId = Math.max(0, ...all.map((s) => s.id ?? 0)) + 1
    resetDoc({
      ...emptyStage(),
      id: nextId,
      order: orderForInsertBefore(all, before),
      requires: before.requires,
    })
    setPendingInsert({ successorId: before.id ?? 0 })
    setSelection(null)
    setInspect(null)
    setTesting(false)
    setSaveMsg({ ok: true, text: `S${nextId} を作成中（保存で S${before.id} の前に挿入）` })
    setView('edit')
  }
  const openStage = (data: StageData) => {
    resetDoc(data)
    setPendingInsert(null)
    setSelection(null)
    setInspect(null)
    setTesting(false)
    setSaveMsg(null)
    setView('edit')
  }
  const importStage = (data: StageData) => {
    resetDoc(data)
    setSelection(null)
    setInspect(null)
    setTesting(false)
  }
  // Persist the edited stage to src/stages/data via the pe bridge (validates first).
  const saveStage = async () => {
    try {
      validateStageData(doc)
    } catch (err) {
      setSaveMsg({ ok: false, text: `検証エラー: ${(err as Error).message}` })
      return
    }
    setSaveMsg({ ok: true, text: '保存中…' })
    const res = await pe.save(doc)
    if (!res.ok) {
      setSaveMsg({ ok: false, text: `保存できません: ${(res.errors ?? [res.hint ?? '失敗']).join(' / ')}` })
      return
    }
    // A new stage was auto-numbered: adopt the id so the next save overwrites.
    const savedId = res.id ?? doc.id ?? 0
    if (res.id !== undefined && res.id !== doc.id) replaceDoc({ ...doc, id: res.id })

    // Created via "insert between": its `order` already places it before the
    // successor on the map, and gating (`requires`) is set independently — so no
    // re-link is needed. Just report it and clear the one-shot flag.
    if (pendingInsert) {
      const successorId = pendingInsert.successorId
      setPendingInsert(null)
      setSaveMsg({
        ok: true,
        text: `✓ S${savedId} を S${successorId} の前に挿入${res.overwrote ? '（上書き）' : '（新規）'}`,
      })
      return
    }
    setSaveMsg({ ok: true, text: `✓ S${savedId} を保存${res.overwrote ? '（上書き）' : '（新規）'}` })
  }
  // Apply a found solution to the stage defaults + ball, then test-run it.
  const previewSolution = (ex: SolveExample) => {
    let next: StageData = { ...doc, initialParams: { ...ex.params } }
    if (
      ex.position ||
      ex.velocity ||
      ex.mass !== undefined ||
      ex.restitution !== undefined ||
      ex.charge !== undefined
    ) {
      const ball = { ...doc.balls[0] }
      if (ex.position) ball.position = { ...ex.position }
      if (ex.velocity) ball.velocity = { ...ex.velocity }
      if (ex.mass !== undefined) ball.mass = ex.mass
      if (ex.restitution !== undefined) ball.restitution = ex.restitution
      if (ex.charge !== undefined) ball.charge = ex.charge
      next = { ...next, balls: [ball, ...doc.balls.slice(1)] }
    }
    if (ex.springK !== undefined && doc.springs?.length) {
      next = { ...next, springs: doc.springs.map((sp) => ({ ...sp, k: ex.springK as number })) }
    }
    setDoc(next)
    setSelection({ kind: 'ball', index: 0 })
    setTesting(true)
  }

  // Keyboard shortcuts (undo/redo/delete/cancel) via a ref so we subscribe once.
  const handlers = useRef({ undo, redo, deleteSelected, cancelPending: () => { setPendingPulley(null); setPendingConnect(null); setPolygonTool(false) } })
  useEffect(() => {
    handlers.current = { undo, redo, deleteSelected, cancelPending: () => { setPendingPulley(null); setPendingConnect(null); setPolygonTool(false) } }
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

  const editDisabled = testing

  if (view === 'home') {
    return (
      <EditorHome
        onOpen={openStage}
        onNew={newStage}
        onInsertBefore={insertBefore}
        onDashboard={() => setView('dashboard')}
        onStore={() => setView('store')}
      />
    )
  }
  if (view === 'dashboard') {
    return <DashboardView onBack={() => setView('home')} />
  }
  if (view === 'store') {
    return <StoreEditor onBack={() => setView('home')} />
  }

  // Real game-screen experiment: load the edited stage into the game store and
  // hand the whole screen to the shared experiment layout. Returning preserves
  // the editor document (it lives in this component's state, untouched here).
  if (playing) {
    return (
      <div className="flex h-screen flex-col">
        <header className="flex items-center gap-2 border-b px-3 py-2">
          <Button size="sm" variant="outline" onClick={() => setPlaying(false)}>
            ← エディタに戻る
          </Button>
          <span className="text-sm font-semibold">ゲーム画面で実験</span>
          <span className="ml-1 text-xs text-muted-foreground">
            編集中のステージをサンドボックスで実行中（全観測Lv・全レバー有効）
          </span>
          <Button
            size="sm"
            variant="outline"
            className="ml-auto"
            onClick={() => useGame.getState().loadSharedStage(doc)}
            title="編集内容を読み直して最初から"
          >
            再読込
          </Button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-3 bg-muted/30 p-4">
          <ExperimentView />
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-screen flex-col">
      <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setPendingInsert(null)
            setView('home')
          }}
          disabled={editDisabled}
        >
          ← 一覧へ
        </Button>
        <span className="mr-1 text-sm font-semibold">
          {doc.title || '（無題）'} <span className="text-xs text-muted-foreground">S{doc.id}</span>
        </span>
        <Button size="sm" variant="outline" onClick={newStage} disabled={editDisabled}>
          新規
        </Button>
        <span className="mx-1 h-5 w-px bg-border" />
        <Button size="sm" variant="outline" onClick={undo} disabled={!canUndo || editDisabled}>
          元に戻す
        </Button>
        <Button size="sm" variant="outline" onClick={redo} disabled={!canRedo || editDisabled}>
          やり直し
        </Button>
        <span className="mx-1 h-5 w-px bg-border" />
        <span className="text-xs text-muted-foreground">追加:</span>
        <Button size="sm" variant="secondary" onClick={() => addStatic(newWall(doc.camera.center, collectIds(doc)))} disabled={editDisabled}>
          壁
        </Button>
        <Button size="sm" variant="secondary" onClick={() => addStatic(newSlope(doc.camera.center, collectIds(doc)))} disabled={editDisabled}>
          斜面
        </Button>
        <Button size="sm" variant="secondary" onClick={() => addStatic(newArc(doc.camera.center, collectIds(doc)))} disabled={editDisabled}>
          円弧
        </Button>
        <Button size="sm" variant="secondary" onClick={() => addStatic(newGoal(doc.camera.center, collectIds(doc)))} disabled={editDisabled}>
          ゴール
        </Button>
        <Button size="sm" variant="secondary" onClick={() => addStatic(newHazard(doc.camera.center, collectIds(doc)))} disabled={editDisabled}>
          ハザード
        </Button>
        <Button size="sm" variant="secondary" onClick={() => addStatic(newWaypoint(doc.camera.center, collectIds(doc)))} disabled={editDisabled}>
          ウェイポイント
        </Button>
        <Button size="sm" variant="secondary" onClick={() => addStatic(newBreakWall(doc.camera.center, collectIds(doc)))} disabled={editDisabled}>
          壊れ壁
        </Button>
        <Button size="sm" variant="secondary" onClick={() => addStatic(newAttractor(doc.camera.center, collectIds(doc)))} disabled={editDisabled}>
          アトラクタ
        </Button>
        <Button size="sm" variant="secondary" onClick={() => addStatic(newFluid(doc.camera.center, collectIds(doc)))} disabled={editDisabled}>
          流体
        </Button>
        <Button size="sm" variant="secondary" onClick={() => addStatic(newCharge(doc.camera.center, collectIds(doc)))} disabled={editDisabled}>
          電荷
        </Button>
        <Button size="sm" variant="secondary" onClick={() => addStatic(newField(doc.camera.center, collectIds(doc)))} disabled={editDisabled}>
          場(電磁)
        </Button>
        <Button size="sm" variant="secondary" onClick={addBallBody} disabled={editDisabled}>
          ボール
        </Button>
        <Button
          size="sm"
          variant={polygonTool ? 'default' : 'secondary'}
          onClick={armPolygon}
          disabled={editDisabled}
          title="頂点をクリックして配置し、最初の頂点をクリックして閉じる（凸多角形・並進のみの可動ブロック）"
        >
          多角形
        </Button>
        <Button size="sm" variant="secondary" onClick={addSpring} disabled={editDisabled}>
          バネ
        </Button>
        <Button size="sm" variant="secondary" onClick={addRope} disabled={editDisabled}>
          ロープ
        </Button>
        <Button size="sm" variant="secondary" onClick={addRod} disabled={editDisabled}>
          棒
        </Button>
        <Button size="sm" variant="secondary" onClick={addConstantForce} disabled={editDisabled} title="物体に紐をつけ一定の力で引き続ける装置（向き・大きさ・編集可否を設定）">
          定力装置
        </Button>
        <span className="mx-1 h-5 w-px bg-border" />
        <span className="text-xs text-muted-foreground">滑車:</span>
        <Button
          size="sm"
          variant={pendingPulley === 'fixed' ? 'default' : 'secondary'}
          onClick={() => setPendingPulley((p) => (p === 'fixed' ? null : 'fixed'))}
          disabled={editDisabled || !doc.ropes?.length}
          title="ロープ上をクリックして定滑車を追加"
        >
          定滑車
        </Button>
        <Button
          size="sm"
          variant={pendingPulley === 'movable' ? 'default' : 'secondary'}
          onClick={() => setPendingPulley((p) => (p === 'movable' ? null : 'movable'))}
          disabled={editDisabled || !doc.ropes?.length}
          title="ロープ上をクリックして動滑車（=荷重ボール）を追加"
        >
          動滑車
        </Button>
        <span className="mx-1 h-5 w-px bg-border" />
        <span className="text-xs text-muted-foreground">計測:</span>
        <Button
          size="sm"
          variant={measureTool === 'ruler' ? 'default' : 'secondary'}
          onClick={toggleRuler}
          disabled={editDisabled}
          title="ものさしを置いて距離・角度を測る（端点をドラッグ）"
        >
          ものさし
        </Button>
        <Button
          size="sm"
          variant={measureTool === 'protractor' ? 'default' : 'secondary'}
          onClick={toggleProtractor}
          disabled={editDisabled}
          title="分度器で角度を測る（端点で角度・頂点で移動）"
        >
          分度器
        </Button>
        <span className="mx-1 h-5 w-px bg-border" />
        <Select value={snap} options={SNAPS} onChange={setSnap} />
        <div className="ml-auto flex items-center gap-2">
          {saveMsg && (
            <span className={`text-xs ${saveMsg.ok ? 'text-emerald-600' : 'text-destructive'}`}>
              {saveMsg.text}
            </span>
          )}
          <Button
            size="sm"
            variant="default"
            onClick={saveStage}
            disabled={editDisabled}
            title="検証して src/stages/data/ に保存（バックグラウンドで pe が走る）"
          >
            更新
          </Button>
          <Button
            size="sm"
            variant={showTrajectory ? 'secondary' : 'outline'}
            onClick={() => setShowTrajectory((s) => !s)}
            title="テスト実行中の各質点の軌跡の表示"
          >
            軌跡 {showTrajectory ? 'ON' : 'OFF'}
          </Button>
          <Button
            size="sm"
            variant={testing ? 'default' : 'outline'}
            onClick={() => {
              setPendingPulley(null)
              setInspect(null)
              setTesting((t) => !t)
            }}
          >
            {testing ? '■ 停止' : '▶ テスト実行'}
          </Button>
          <Button size="sm" variant="default" onClick={playInGame} title="編集中のステージを実際のゲーム画面で実験">
            🎮 ゲームで実験
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <div className="relative flex-1 p-3">
          <EditorCanvas
            doc={doc}
            selection={selection}
            snap={snap}
            testing={testing}
            showTrajectory={showTrajectory}
            pendingPulley={pendingPulley}
            pendingConnect={pendingConnect}
            polygonTool={polygonTool}
            onAddPolygon={addPolygon}
            measureTool={measureTool}
            ruler={ruler}
            protractor={protractor}
            onRulerChange={setRuler}
            onProtractorChange={setProtractor}
            onSelect={setSelection}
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
            <div className="pointer-events-none absolute inset-x-0 top-6 flex justify-center">
              <div className="rounded-md bg-indigo-600/90 px-3 py-1 text-xs font-medium text-white shadow">
                {pendingPulley === 'fixed' ? '定滑車' : '動滑車'}を追加: ロープ上をクリック（Esc でキャンセル）
              </div>
            </div>
          )}
          {pendingConnect && (
            <div className="pointer-events-none absolute inset-x-0 top-6 flex justify-center">
              <div className="rounded-md bg-emerald-600/90 px-3 py-1 text-xs font-medium text-white shadow">
                端点{pendingConnect.end === 'a' ? 'A' : 'B'}を接続: 壁の角/斜面の端点（ピン）かエッジ（スライド）をクリック（Esc でキャンセル）
              </div>
            </div>
          )}
          {connectError && (
            <div className="pointer-events-none absolute inset-x-0 top-6 flex justify-center">
              <div className="rounded-md bg-red-600/90 px-3 py-1 text-xs font-medium text-white shadow">
                {connectError}
              </div>
            </div>
          )}
          {polygonTool && (
            <div className="pointer-events-none absolute inset-x-0 top-6 flex justify-center">
              <div className="rounded-md bg-indigo-600/90 px-3 py-1 text-xs font-medium text-white shadow">
                多角形を作図: 頂点をクリックで配置 →（3点以上で）最初の頂点をクリックして閉じる（Esc でキャンセル）
              </div>
            </div>
          )}
        </div>
        <aside className="flex w-96 shrink-0 flex-col gap-3 overflow-y-auto border-l p-3">
          <Card>
            <CardContent className="p-3">
              <BodyInspector
                doc={doc}
                selection={selection}
                onChange={commit}
                onDelete={deleteSelected}
                onArmConnect={armConnect}
              />
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-3">
              <MetaForm doc={doc} onChange={setDoc} />
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-3">
              <ExtraGoalEditor doc={doc} onChange={setDoc} />
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-3">
              <SolverPanel doc={doc} onPreview={previewSolution} />
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-3">
              <ExportPanel doc={doc} onImport={importStage} />
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  )
}
