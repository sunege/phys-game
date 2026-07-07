import { useRef, useState } from 'react'
import {
  ChevronLeft,
  Coins,
  FilePlus2,
  FlaskConical,
  FolderOpen,
  Maximize,
  Save,
  Store,
} from 'lucide-react'
import { ExperimentView } from '@/components/ExperimentView'
import { ExtraGoalToast } from '@/components/ExtraGoalToast'
import { RewardNotice } from '@/components/RewardNotice'
import { SandboxEditor } from '@/components/SandboxEditor'
import { ShopPanel } from '@/components/ShopPanel'
import { StageBanner } from '@/components/StageBanner'
import { StageHint } from '@/components/StageHint'
import { ToolPurchaseLayer } from '@/components/ToolPurchaseLayer'
import { Button } from '@/components/ui/button'
import { KebabMenu, MenuItem, useMenuClose } from '@/components/ui/kebab-menu'
import { Pill } from '@/components/ui/pill'
import { emptyStage, toJson, useStageDoc, type Selection } from '@/editor/doc'
import { STAGES, displayOrder, validateStageData } from '@/stages'
import { useGame } from '@/state/store'
import { useProgress } from '@/state/progress'

/** "ベースを選ぶ" picker inside the sandbox ⋯ menu: loading a base stage closes
 *  the menu (via the menu-close context) after the selection lands. */
function BaseStagePicker() {
  const close = useMenuClose()
  return (
    <label className="flex flex-col gap-1 px-2.5 pb-1.5 pt-1 text-xs text-muted-foreground">
      既存ステージをベースに読み込む
      <select
        value=""
        onChange={(e) => {
          const id = Number(e.target.value)
          if (id) {
            close()
            useGame.getState().enterSandbox(id)
          }
        }}
        className="rounded-md border bg-background px-2 py-1.5 text-sm text-foreground"
      >
        <option value="">ベースを選ぶ…</option>
        {displayOrder(STAGES).map((s, i) => (
          <option key={s.id} value={s.id}>
            {i + 1}. {s.theme || s.title}
          </option>
        ))}
      </select>
    </label>
  )
}

/** The active-stage screen: charts (left), experiment (center), editor (right).
 *  In sandbox mode it can also switch to the in-game stage editor (編集 ⇄ 実験). */
export function PlayScreen() {
  const sandbox = useGame((s) => s.sandbox)
  const sandboxEditing = useGame((s) => s.sandboxEditing)
  const sandboxData = useGame((s) => s.sandboxData)
  const goToMap = useGame((s) => s.goToMap)
  const coins = useProgress((s) => s.coins)
  const [showShop, setShowShop] = useState(false)

  // The sandbox editor document lives here so it survives the 編集 ⇄ 実験 toggle;
  // it is re-seeded only when a new sandbox session begins (sandboxData changes).
  const stageDoc = useStageDoc(sandboxData ?? emptyStage())
  const [selection, setSelection] = useState<Selection>(null)
  const [snap, setSnap] = useState(0.5)
  // Re-seed the editor document when a new session's data arrives, by comparing
  // against the data we last seeded from (React's "adjust state on prop change"
  // pattern — runs once during render, no effect, no cascading renders).
  const [seededFrom, setSeededFrom] = useState(sandboxData)
  if (sandboxData && sandboxData !== seededFrom) {
    setSeededFrom(sandboxData)
    stageDoc.resetDoc(structuredClone(sandboxData))
    setSelection(null)
  }

  const editing = sandbox && sandboxEditing

  // Hidden file picker for JSON読み込み.
  const fileInput = useRef<HTMLInputElement>(null)

  // Start over from a blank stage (re-seeds the editor doc via sandboxData and
  // lands in 編集). Confirm first since it discards the current scene + undo history.
  const newStage = () => {
    if (!window.confirm('現在の編集内容を破棄して新規作成しますか？')) return
    useGame.getState().enterSandbox()
  }

  // Download the current scene as stage JSON (same format as the dev editor /
  // src/stages/data). Validate first so we never write a broken stage.
  const exportJson = () => {
    const json = toJson(stageDoc.doc)
    try {
      validateStageData(JSON.parse(json))
    } catch (err) {
      window.alert(`書き出せません: ${(err as Error).message}`)
      return
    }
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `stage${stageDoc.doc.id}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  // Load a stage JSON file into the editor doc (fresh undo history) and show it.
  const importJson = async (file: File) => {
    try {
      const data = validateStageData(JSON.parse(await file.text()))
      stageDoc.resetDoc(data)
      setSelection(null)
      if (!sandboxEditing) useGame.getState().enterSandboxEdit()
    } catch (err) {
      window.alert(`読み込めません: ${(err as Error).message}`)
    }
  }

  return (
    <div className="relative flex h-full flex-col gap-3 overflow-hidden bg-muted/30 p-4">
      {/* Slim toolbar (no card chrome): back + stage identity left, actions right. */}
      <header className="flex items-center justify-between gap-4 px-1">
        <div className="flex min-w-0 shrink items-center gap-3">
          <Button variant="ghost" size="sm" onClick={goToMap} className="shrink-0 -ml-2">
            <ChevronLeft className="size-4" /> マップ
          </Button>
          {sandbox && (
            <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-violet-100 px-3 py-1 text-xs font-medium text-violet-700">
              <FlaskConical className="size-3.5" /> サンドボックス
            </span>
          )}
          {!editing && <StageBanner />}
          {/* The learning-goal hint shares the toolbar row and truncates when tight. */}
          {!editing && <StageHint className="hidden max-w-[32rem] lg:block" />}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {sandbox ? (
            // Sandbox: shop pill + 編集⇄実験 toggle stay visible; the file/base
            // operations tuck into the ⋯ menu so the toolbar stays one band.
            <>
              <Pill onClick={() => setShowShop(true)} title="コインでツール・配置オブジェクトを買う">
                <Store className="size-3.5" /> ショップ
              </Pill>
              <div className="flex items-center overflow-hidden rounded-full border bg-card text-xs font-medium">
                <button
                  type="button"
                  onClick={() => useGame.getState().enterSandboxEdit()}
                  className={[
                    'px-3 py-1.5 transition',
                    editing
                      ? 'bg-foreground text-background'
                      : 'text-muted-foreground hover:text-foreground',
                  ].join(' ')}
                >
                  ✏️ 編集
                </button>
                <button
                  type="button"
                  onClick={() => useGame.getState().runSandboxData(stageDoc.doc)}
                  className={[
                    'px-3 py-1.5 transition',
                    !editing
                      ? 'bg-foreground text-background'
                      : 'text-muted-foreground hover:text-foreground',
                  ].join(' ')}
                >
                  ▶ 実験
                </button>
              </div>
              <KebabMenu title="ファイル操作">
                <MenuItem icon={<FilePlus2 className="size-4" />} onClick={newStage}>
                  新規作成
                </MenuItem>
                <MenuItem icon={<Save className="size-4" />} onClick={exportJson}>
                  JSON書き出し
                </MenuItem>
                <MenuItem
                  icon={<FolderOpen className="size-4" />}
                  onClick={() => fileInput.current?.click()}
                >
                  JSON読み込み
                </MenuItem>
                <div className="my-1 border-t" />
                <BaseStagePicker />
              </KebabMenu>
              <input
                ref={fileInput}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) importJson(file)
                  e.target.value = '' // allow re-importing the same file
                }}
              />
            </>
          ) : (
            <Pill title="コイン">
              <Coins className="size-3.5 text-amber-500" />
              <span className="tabular-nums text-foreground">{coins}</span>
            </Pill>
          )}
          {/* 全画面 sits at the far top-right in both campaign and sandbox 実験. */}
          {!editing && (
            <Pill
              onClick={() => useGame.getState().setImmersive(true)}
              title="全画面表示（マウスを画面の端に寄せるとパネルが現れます）"
            >
              <Maximize className="size-3.5" /> 全画面
            </Pill>
          )}
        </div>
      </header>

      {editing ? (
        <SandboxEditor
          stageDoc={stageDoc}
          selection={selection}
          setSelection={setSelection}
          snap={snap}
          setSnap={setSnap}
        />
      ) : (
        <ExperimentView />
      )}

      {/* Sandbox: shop side sheet so placeable objects (and tools/caps) can be
          bought without round-tripping to the map. */}
      {sandbox && <ShopPanel open={showShop} onClose={() => setShowShop(false)} />}

      {/* Celebration overlays (cover the whole play area). */}
      <ExtraGoalToast />
      <RewardNotice />
      {/* In-place tool purchase: success panel / not-enough-coins toast. */}
      <ToolPurchaseLayer />
    </div>
  )
}
