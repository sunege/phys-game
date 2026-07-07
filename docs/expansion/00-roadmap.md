# 拡張ロードマップ（Physics Explorer）

2026-06-13 にユーザーと方針合意。**回転剛体は対象外**（自作・決定論・Matter.js禁止の制約下で
実装/安定化コストが見合わないため、明示的にスコープ外）。本ディレクトリは「観測能力・編集能力を
獲得して力学を体験理解する」という製品の背骨を保ったまま、扱える物理概念とインタラクションを
増やすための段階別設計プラン。**各フェーズは単独で動く粒度**で切ってあり、新しいセッションでも
この `00-roadmap.md` ＋ 当該フェーズの `NN-*.md` を読めば実装に着手できる。

関連既存ドキュメント: プロジェクト規約は `/CLAUDE.md`、要件は `/要件.md`、進行システムと
ステージエディタの経緯は memory の `progression-system-plan` / `stage-editor-plan`。

---

## フェーズ一覧と依存関係

| # | ファイル | 内容 | 主な教育概念 | 依存 |
|---|---------|------|------------|------|
| 1 | `01-force-generators.md` | 力生成器の抽象化 ＋ 空気抵抗 | 終端速度・力の重ね合わせ | なし（基盤） |
| 2 | `02-per-body-params.md` | per-body 編集パラメータ ＋ クリック選択編集（質量・反発係数） | 質量・反発の効き | なし（基盤） |
| 3 | `03-ball-collisions.md` | ボール同士の衝突 ＋ 運動量観測 | 運動量保存・弾性/非弾性衝突 | 2（質量/反発が load-bearing 化） |
| 4 | `04-force-visualization.md` | 拘束力の可視化（自由体図）＋ エネルギー内訳グラフ | 垂直抗力・摩擦・保存則 | 1（drag力の描画）, 3（接触力） |
| 5 | `05-springs.md` | バネ/コネクタ ＋ 弾性エネルギー | 単振動・エネルギー交換 | 1（力生成器）, 2（k編集）, 4（弾性PE） |
| 6 | `06-field-forces.md` | 中心力（軌道）・電荷/磁力・浮力ゾーン | 逆2乗則・場・浮力 | 1（力生成器）, 2（電荷編集） |
| 7 | `07-later-enhancements.md` | 観測体験ツール ＋ ゲーム/進行拡張 | （体験・動機づけ） | ほぼ独立 |

**推奨実装順: 1 → 2 → 3 → 4 → 5 → 6 → 7。**
1 と 2 は他フェーズの土台なので必ず先。4 は 1 完了後ならいつでも差し込み可。7 は独立で随時。

```
        ┌──────────────┐
        │ 1 力生成器    │───────────────┐
        └──────┬───────┘               │
               │            ┌──────────▼─────────┐
        ┌──────▼───────┐    │ 4 力可視化/エネルギー │◄──┐
        │ 2 per-body   │    └──────────┬─────────┘   │
        └──────┬───────┘               │             │
   ┌───────────┼───────────┐    ┌──────▼─────┐ ┌─────┴────┐
   │           │           │    │ 5 バネ      │ │ 3 衝突    │
   ▼           ▼           ▼    └────────────┘ └──────────┘
（3 衝突）  （5 k編集）  （6 電荷）
```

---

## 横断アーキテクチャ（拡張性の芯）

現状はボディ種別を1つ足すたびに `engine/types.ts`（union）→ `engine/collision.ts` →
`engine/world.ts`（detect 分岐）→ `stages/schema.ts`（validate）→ `render/renderer.ts`（draw）→
`editor/doc.ts`（factory）→ `editor/EditorApp.tsx`（ツールバー）→ `editor/BodyInspector.tsx` の
**6〜8箇所を同じパターンで触っている**。以下の3抽象を入れると、ほとんどの拡張が「足すだけ」になる。
本ロードマップの各フェーズはこの3抽象の上に乗る。

### A. 力生成器（ForceGenerator）— フェーズ1で導入
重力・空気抵抗・バネ・中心力・浮力・クーロン力は全部「world と ball から力(N)を返す関数」。
`engine/forces.ts` をこの形に一般化し、`step` は生成器の合力 ÷ 質量で加速度を作って速度に積む。
**新しい力は1関数の追加で済み、step を触らずに増やせる**。詳細は `01`。

### B. per-body 編集パラメータのスキーマ化 — フェーズ2で導入
今の `EditableKey`（`gravity`/`friction`/`initialPosition`/`initialVelocity`）は実質グローバル
＋ball[0]限定。「オブジェクトをクリックして質量/反発/バネ定数を編集」は、
**各 body が editable なフィールド集合を宣言し progress でgateする**形に一般化する話。
これを入れると質量・反発・k・電荷の編集が全部この1モデルに集約され、solver の掃引次元も
body フィールドから生成できる。詳細は `02`。

### C. ボディ種別レジストリ（任意・後回し可）
`detect` / `draw` / `validate` / factory を type ごとのテーブル登録にして switch 連打を1エントリ追加に
変える。**body 種別が ~8 を超えたあたりで投資価値が出る**。現状の switch でも数種なら十分回るので
必須ではない。導入するなら `06`（場の力で静的体が増える）の前が好機。判断材料は本節末の
「ボディ種別を1つ足すときに触るファイル」を参照。

---

## 拡張レシピ（このコードベースで「1個足す」手順）

新フェーズの着手前に、対象がどのレシピに当たるかを確認すると速い。**ファイルパスと関数名は
2026-06-13 時点の実体**。着手時に存在確認すること（リファクタで移動している可能性）。

### レシピ① グローバル物理パラメータを足す（例: 空気抵抗係数）
1. `engine/types.ts` `WorldParams` に**任意フィールド**で追加（`drag?: number`）。任意にすると
   既存 JSON / `initialParams` が無改修で通る。
2. `engine/world.ts` `step` で使用（力生成器経由が望ましい→レシピ④）。
3. `stages/schema.ts` `validateStageData` の `initialParams` チェックに**任意の数値**として追加
   （`if (p.drag !== undefined && !isNum(p.drag)) fail(...)`）。
4. `state/store.ts`: `setX` アクション ＋ `applyParams` 経由で in-place 反映（running 中は trial.dirty）。
5. `components/EditorPanel.tsx`: スライダー（上限は `caps` 参照＝アップグレード対象なら）。
6. `editor/MetaForm.tsx`: 初期 param 欄に追加。
7. グラフ軸にするなら `state/metrics.ts` の `RESULT_METRICS` に `requiresEditable` 付きで追加。
8. solver で振るなら `editor/solver.ts` に掃引次元を追加（COMBO_CAP の縮約に組み込む）。

### レシピ② 静的ボディ種別を足す（例: ハザード/ウェイポイントと同型）
触る順: `engine/types.ts`（union に追加）→ `engine/collision.ts`（`ballOverlapsRect` 流用の判定 or
コライダ）→ `engine/world.ts`（`detect` 分岐 ＋ step での効果）→ `stages/schema.ts`（rect 系は
`s.type === 'wall' || ...` の条件と固有フィールド検証を追加。エラーメッセージは `${s.type} needs
position/half` 形式）→ `render/renderer.ts`（draw 関数）→ `editor/doc.ts`（`newX` factory）→
`editor/EditorApp.tsx`（ツールバーボタン）→ `editor/BodyInspector.tsx`（固有フィールド欄。矩形系は
汎用 move/resize/hitTest を流用）。**テスト**: `world.test.ts`（挙動）＋ `schema.test.ts`（受理/拒否）。
ウェイポイント/破壊壁の追加コミットがこの全パターンの実例。

### レシピ③ 観測量（グラフ軸/オーバーレイ）を足す
- 時系列: `state/metrics.ts` `Sample` にフィールド追加 → `state/store.ts` `tick` の `series.push` で算出 →
  `REALTIME_METRICS` に `minLevel` 付きで登録。
- 試行集計: `RESULT_METRICS` に追加（成果系=`minLevel` のみ / 入力系=`requiresEditable` も）。
- ベクトルオーバーレイ: `render/overlays.ts` に `drawX` → `render/renderer.ts` で
  `観測Lv && overlayVisible` の両方で gate。トグルは `state/store.ts` `OverlayKey` ＋ `OverlayToggles`。
- 観測**レベル**自体は §5 で 1–5 固定。新概念は基本「既存レベル内の新しい読み取り」として足す
  （例: 運動量は Lv2 速度の中、弾性エネルギーは Lv5 エネルギーの中）。レベルを増やすのは要件変更扱い。

### レシピ④ 力生成器を足す（フェーズ1導入後）
`engine/forces.ts` に `ForceGenerator` を1つ追加し、`world.ts` の生成器リストに登録するだけ。
FBD（フェーズ4）対応なら `ball.appliedForces` に `{ kind, vector }` を記録する。詳細は `01`/`04`。

### レシピ⑤ 編集レバー（EditableKey）を足す（フェーズ2導入後）
`stages/types.ts` `Editable`/`EditableKey` 拡張 → `state/progress.ts` の `editables` 初期値・reward・
`caps`/`resolveEditable` → `state/metrics.ts` の `requiresEditable` 軸 → `editor/solver.ts` の掃引次元 →
編集UI（per-body なら `02` の選択インスペクタ）。`schema.ts` の `EDITABLE_KEYS`（lockedEditable 検証）も更新。

---

## 決定論・安定性の共通注意（全フェーズ共通）

- **決定論は絶対**（要件§13）。新しい力/衝突も `world`+`params` の純関数に保つ。乱数・実時間・
  浮動小数の非決定的順序（Set/Map反復順依存）を入れない。複数ボディ処理は**配列インデックス順固定**。
- **半陰的 Euler の安定限界**: 速度依存力（drag）は線形 `F=-b·v` を基本にすると無条件に近く安定。
  バネ（フェーズ5）は `k·dt²/m` が大きいと発散→ k を `caps` で上限化 ＋ 任意で減衰項。必要なら
  サブステップ（`step` 内で dt 分割）を検討。`FIXED_DT=1/60` は変えない。
- **接触の閾値設計を踏襲**: 反発/破壊は `RESTITUTION_SPEED_THRESHOLD`（接近法線速度 0.5m/s）で
  ゲートする既存思想を、ボール同士衝突（フェーズ3）でも同一に使う＝フレーム位相非依存。
- **法線力の一般化**: `collision.ts resolveContactVelocity` は現状 `gravityAccel` から法線力を出す。
  フェーズ1で「接触以外の正味加速度（重力＋drag＋バネ…）」を渡す形に変えると、将来の力が摩擦に
  正しく効く。静止球は v≈0 ⇒ drag≈0 なので**フェーズ1時点では挙動不変**（回帰テストで担保）。
- **solver の組合せ爆発**: 編集次元（質量/反発/電荷…）が増えると `sweepSolvability` の combo が乗算で
  膨らむ。新次元は**粗い格子**＋ `COMBO_CAP=3500` の縮約ループに必ず組み込む。
- **検証方針（既存踏襲）**: 物理・解の存在は単体テスト（`engine/*.test.ts`, `stages/*.test.ts`）で
  決定論的に。描画/オーバーレイは screenshot。headless の RAF は間引かれるので wall-clock では物理前進を
  確認できない（`npm run dev` で目視 ＋ テストで担保）。

---

## 各フェーズ共通の「完了の定義」テンプレ

1. `npm test`（Vitest）green ＝ 新挙動の単体テスト ＋ 既存回帰が壊れていない。
2. `npm run lint` clean / `npm run build`（型チェック＋本番ビルド）green。
3. 新メカが load-bearing になる**デモステージを最低1枚** `src/stages/data/stageN.json` に追加し、
   `stages.test.ts`（press-run 失敗＋解の存在）と必要なら `extra-goals.test.ts` を更新。
4. `editor` 側のツール/インスペクタ/solver 対応（該当フェーズのみ）。
5. `CLAUDE.md` の該当ブロックと memory（`progression-system-plan` または本ロードマップ）を更新。
