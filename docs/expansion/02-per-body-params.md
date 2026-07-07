# フェーズ2: per-body 編集パラメータ ＋ クリック選択編集

> **✅ 実装済み（2026-06-13）**。T2.1–T2.7 完了。store=`initialOverrides:Record<id,BallOverride>`＋`selectedBallId`
> （`buildWorld`/`applyOverride`/`ballView`、選択中ボールを initialPosition/Velocity/Mass/Restitution にミラー）、
> `Editable` に mass/restitution、`caps.massMax`＋`MASS_MIN`、クリック選択（ExperimentCanvas→renderer 選択リング）、
> EditorPanel 質量/反発スライダー、solver mass/rest 掃引（予算超過時 mass→rest 優先縮約）、`TrialLog.mass`＋metrics軸、
> 質量解放=S10報酬→S11「重さと終端速度」デモ。**反発はレバー配線のみ・Phase2 では未解放**（load-bearing はフェーズ3）。
> 計114テスト/lint/build green。詳細は CLAUDE.md「今後の拡張ロードマップ」。

**目的**: 編集レバーを「グローバル＋ball[0]限定」から「**各ボディが editable フィールド集合を宣言し
progress でgate**」へ一般化する。最初の per-body レバーとして**質量 `mass`・反発係数 `restitution`** を
クリック選択→インスペクタで編集できるようにする。「オブジェクトをクリックしてパラメータ編集」の本体。

**教育的価値**: 質量が加速度に効かない（自由落下は質量非依存）／反発で跳ね方が変わる、を体験。
さらに質量はフェーズ3（運動量 `p=mv`）・破壊壁（`KE=½mv²`）で、反発はフェーズ3の衝突で load-bearing 化。

**依存**: なし（基盤）。ただし**フェーズ3/5/6 の編集UIの土台**になるので先に。

---

## 現状の把握（着手前に読む）

- `stages/types.ts`: `Editable = { gravity, friction, initialPosition, initialVelocity }`、
  `EditableKey = keyof Editable`。`StageDef.lockedEditable?: EditableKey[]`（禁止リスト）、
  `positionRange?`（初期位置編集の有効化条件）。
- `state/progress.ts`: `editables: EditableKey[]`（初期 `['gravity','initialPosition']`）、
  `caps: { gravityMax, frictionMax, velocityMax }`、`velocityRangeFor(caps)`、
  `resolveEditable(stage, progress)`（`allow(k)=has(k) && !locked.has(k)`）、`UPGRADES`、`reward.addEditable`。
- `state/store.ts`: `initialPosition`/`initialVelocity`（**ball[0] のみ**）、`setInitialPosition/Velocity`
  （idle 限定→ `rebuildIdle`）、`buildWorld(stage, params, init)` が `balls[0]` に上書き適用。
  `defaultInit(stage)` が `build().balls[0]` から既定値。
- `schema.ts`: `BallSpec`（id/position/velocity/radius/mass/restitution）、`EDITABLE_KEYS`
  （lockedEditable 検証用）。
- `editor/BodyInspector.tsx`: ボディ選択編集（ゴール速度欄・壁 breakEnergy・WP order など）。
  `editor/fields.tsx` が共通フォーム部品。**ゲーム側にはボディ選択インスペクタは無い**（編集は
  EditorPanel スライダー＋canvas ドラッグのみ）。
- 描画/選択: `render/renderer.ts` がハンドル/ドラッグヒント、`render/overlays.ts velocityHandleWorld`。
  ゲームの canvas は `ExperimentCanvas`、ヒットテスト/ドラッグは canvas 側。

---

## 設計

### モデルの一般化: 「ball[0] の初期条件」→「ボディ別の初期条件オーバーライド」

`store` の `initialPosition`/`initialVelocity`（単一）を、**ボール id をキーにしたオーバーライド表**に
拡張する。最小破壊で進めるため、既存の単一フィールドは「選択中ボールのビュー」として維持しつつ、
内部表現を表に変える。

```ts
interface BallOverride {
  position?: Vec2
  velocity?: Vec2
  mass?: number
  restitution?: number
}
// store: ball id → override（idle で適用、build 後に上書き）
initialOverrides: Record<string, BallOverride>
selectedBallId: string | null   // クリック選択中のボール
```

`buildWorld` は `balls.map` 後、各 ball.id に対応する override を適用（現状 `balls[0]` 限定を全ボールへ）。
後方互換: 単一ボールステージでは `selectedBallId = balls[0].id` を既定選択にすれば EditorPanel の
従来スライダーがそのまま動く。

### 編集レバーの拡張（`stages/types.ts` / `progress.ts` / `schema.ts`）

```ts
export interface Editable {
  gravity: boolean; friction: boolean
  initialPosition: boolean; initialVelocity: boolean
  mass: boolean          // 追加
  restitution: boolean   // 追加
}
```
- `EDITABLE_KEYS`（schema.ts）に `'mass'`,`'restitution'` を追加（lockedEditable 検証）。
- `caps` に `massMax`（例 5）追加。`restitution` は 0–1 固定なので cap 不要。`mass` の下限は >0
  （0 除算回避、例 0.1）。
- `resolveEditable`: `mass: allow('mass')`、`restitution: allow('restitution')`。これらは
  **positionRange のような前提条件は不要**（どのボールにも効く＝初速と同じ「player所有なら全ステージ」型）。
- 解放チェーン: いずれかのステージ reward.addEditable に `['mass']` / `['restitution']` を載せる
  （新デモステージ or 既存ステージの報酬として。実装時に進行設計と整合）。

### クリック選択 → インスペクタ（ゲーム側）

- **選択**: `ExperimentCanvas` の onDown で、まずボールをヒットテスト（中心からの距離 ≤ radius）。
  ヒットしたら `setSelectedBall(id)`。背景クリックで選択解除（既存のパン fallthrough と非干渉に）。
- **インスペクタ**: 選択中ボールの editable フィールドだけをスライダー表示する小パネル。
  - 位置/速度は既存の `setInitialPosition/Velocity` を「選択中ボール」対象に一般化。
  - 質量/反発は新アクション `setBallMass(id, m)` / `setBallRestitution(id, e)`（idle 限定→`rebuildIdle`）。
  - **EditorPanel を選択ボディ対応に拡張**するのが最小（新規パネルを作らず、EditorPanel の初期条件欄を
    「選択中ボール」のものにする）。複数ボール無しの既存ステージは挙動不変。
- 描画: 選択中ボールをハイライト（renderer に `selectedBallId` を渡し、輪郭強調）。

### グラフ・solver

- `state/metrics.ts`: `RESULT_METRICS` に `mass`（`requiresEditable:'mass'`）。`Sample`/`TrialLog` に
  ball[0] の mass を載せるなら `TrialLog.mass` 追加（finalizeTrial で記録）。運動量はフェーズ3で。
- `editor/solver.ts`: `mass` `[0.5,1,2]`、`restitution` `[0,0.3,0.6,0.9]` の粗格子を掃引次元に追加。
  **combo 爆発に注意** — 既存の `posN--/velN--` 縮約ループに mass/restitution の縮約も組み込む
  （優先度: velocity > restitution > mass > position など。COMBO_CAP=3500 を守る）。
  `simulateTrial` はボールに position/velocity を上書きしているので、同様に mass/restitution も上書き。

### エディタ（BodyInspector）

- `BallSpec` は既に mass/restitution を持つので、`BodyInspector.tsx` に**ボール選択時の mass/restitution
  欄**を追加（数値フィールド）。`doc.ts newBall` は既定 mass/restitution なし（makeBall 既定を使用）。

---

## チケット分割

### T2.1 — store の初期条件を per-ball 化
- `initialPosition/Velocity`（単一）→ `initialOverrides: Record<id, BallOverride>` ＋ `selectedBallId`。
- `buildWorld`/`rebuildIdle`/`defaultInit`/`reset`/`loadStage` を全ボール適用に。
- 既存の `setInitialPosition/Velocity` は「選択中ボール（既定=balls[0]）」に作用するよう薄く維持。
- **AC**: 単一ボールステージで `init.test.ts` 全 green（挙動不変）。

### T2.2 — Editable に mass/restitution を追加
- `stages/types.ts` `Editable` 拡張、`schema.ts EDITABLE_KEYS`、`progress.ts caps.massMax`・
  `resolveEditable`・解放チェーン（reward）。
- **AC**: `progress.test.ts`・`schema.test.ts` 更新 green。未解放時はUIに出ない。

### T2.3 — クリック選択（ゲーム canvas）
- `ExperimentCanvas` onDown のヒットテスト＋ `selectedBallId`、背景クリック解除、renderer ハイライト。
- **AC**: クリックでボール選択、選択枠が描画される（screenshot 目視）。既存ドラッグ/パン非干渉。

### T2.4 — 選択ボディのインスペクタ（質量/反発スライダー）
- EditorPanel を選択ボール対応に拡張。`setBallMass/Restitution`（idle 限定）。
- **AC**: idle で mass/restitution を変えて run すると挙動が変わる。running 中は無効（既存 setup-only 規約）。

### T2.5 — エディタ BodyInspector に mass/restitution 欄
- ボール選択時の数値欄。`editor.test.ts` で BallSpec 往復を確認。

### T2.6 — solver に質量/反発の掃引次元
- 粗格子＋縮約ループ組込。`editor.test.ts` の実ステージ main 解が引き続き通ること。

### T2.7 — グラフ軸（質量）＋ デモステージ
- `RESULT_METRICS` の `mass` 軸、`TrialLog.mass` 記録。
- デモ: 「自由落下は質量に依らない」を観測させる軽ステージ、または反発で帯ゴールに入れるステージ。
  `stages.test.ts` 更新。

---

## スコープ外 / 注意
- バネ定数 `k`・電荷 `charge` の編集は本フェーズの仕組み（per-body フィールド＋選択インスペクタ）に
  **そのまま乗る**が、対象オブジェクト（コネクタ/帯電体）はフェーズ5/6で追加。
- 複数ボールの本格運用（衝突）はフェーズ3。本フェーズは「per-body 編集の器」を作るのが主眼で、
  デモは単一ボールでも可。
- mass 下限 >0 を必ずクランプ（0 除算・∞加速を防ぐ）。restitution は 0–1 クランプ。
