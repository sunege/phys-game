# フェーズ5: バネ／コネクタ ＋ 弾性エネルギー

> **✅ 実装済み（2026-06-14）**。T5.1–T5.6 完了。`engine/types.ts` に `Spring`/`SpringEnd`/`World.springs?`、
> `engine/forces.ts` に `springForcesByBall`（フック力＋減衰を両端へ等大反対に配分）＋`springPotentialEnergy`、
> `world.ts step` がプレ更新スナップショットから一括計算したバネ力を正味の場の力へ加算（FBD に `spring` 力を push、
> 半陰的 Euler は k≤caps では安定）。`schema.ts` で `StageData.springs` の検証（端点・dangling 参照）＋clone。
> `renderer.drawSpring`（ジグザグ＋アンカーのペグ、選択ハイライト）。`store` に per-spring の `springOverrides`/
> `selectedSpringId`/`setSpringK`、`Sample.elasticPE = springPotentialEnergy(world)` でエネルギー内訳に弾性が積層。
> 編集レバー `springK`（`Editable`/`EDITABLE_KEYS`/`resolveEditable`/`caps.springKMax`=20/`SPRING_K_MIN`=0.5/
> EditorPanel スライダー/StatusPanel/MetaForm/`metrics` RESULT 軸 `springK`/solver の `SPRING_K_GRID` 掃引）。
> 解放=**S12 報酬 `addEditable:['springK']`** → **S13「バネ」**（k だけ編集可で単振動の最大速度を帯に収める）。
> エディタは「バネ」ツール＝`newSpring`＋スプリング選択/アンカー端点ドラッグ/インスペクタ(k/自然長/減衰/端点)。
> 計143テスト/lint/build green。詳細は `CLAUDE.md`「今後の拡張ロードマップ」。

**目的**: ボディ同士、またはボディと固定アンカーを結ぶ**バネ（コネクタ）**を追加する。フック則
`F=-k·x` の力生成器で、単振動・反発・カタパルト的な打ち出しを作れる。弾性エネルギー `½k·x²` を
エネルギー内訳（フェーズ4）に加える。

**教育的価値**: 単振動（周期）・運動↔弾性エネルギーの交換・バネ定数 k の効き。

**依存**: フェーズ1（力生成器）必須。フェーズ2（k のクリック編集）と フェーズ4（弾性PE/バネ力の
可視化）があると体験が完成。

---

## 現状の把握（着手前に読む）

- ボディは `Ball`（動）と `StaticBody = Wall|Slope|Goal|Hazard|Waypoint`（静）。**ボディ間を結ぶ
  概念は無い**（コネクタは新カテゴリ）。`World = { params, balls, statics, ... }`。
- `engine/forces.ts`: フェーズ1で `ForceGenerator`/`FORCE_GENERATORS` 導入済みの前提。
- `stages/schema.ts StageData`: `balls: BallSpec[]` ＋ `statics: StaticBody[]`。シリアライズは id 参照。
- `editor/doc.ts`: `newWall` 等の factory、`buildWorld`。`EditorApp` ツールバー、`BodyInspector`。

---

## 設計

### データ型（`engine/types.ts`）

バネは静的体でも球でもない**コネクタ**。`World` に新配列を持たせる:
```ts
export type SpringEnd =
  | { body: string }              // ボール id に接続
  | { anchor: Vec2 }              // 固定点に接続
export interface Spring {
  id: string
  type: 'spring'
  a: SpringEnd
  b: SpringEnd
  k: number                       // バネ定数 N/m
  restLength: number              // 自然長 m
  damping?: number                // 減衰 N·s/m（安定化・任意）
}
export interface World {
  // ...既存...
  springs?: Spring[]
}
```
- StageData にも `springs?: Spring[]`（id 参照でシリアライズ可能）。`build()`/`buildWorld` でクローン。

### 力生成器（`engine/forces.ts`）

バネは**2点に等大反対の力**を与えるので、単純な per-ball 生成器ではなく **world 前処理**で各ボールへ
力を配る形にするのが素直:
```ts
// step の力合計ループの中で springs を走査し、両端のボールに力を加算。
export function applySpringForces(world: World): Map<string, Vec2> {
  // 端点位置 = body なら ball.position、anchor なら固定点
  // 伸び x = |d| - restLength、方向 û、力 F = k·x·û（縮む向き）＋ 減衰 -damping·(相対速度·û)û
  // body 端のボールに +F / 反対端に -F を蓄積して返す
}
```
- `step` の「正味力」計算に、`FORCE_GENERATORS`（per-ball）に加えてこのバネ寄与を足す。
  実装は「step 冒頭で springForceByBall を一括計算 → 各 ball のループで netForce に加算」。
- **弾性PE** `½k·x²` を `forces.ts` の `springPotentialEnergy(world)` で合計（エネルギーグラフ用）。
- FBD（フェーズ4）: バネ寄与を `ball.appliedForces.push({kind:'spring', vector:F})`。

### 安定性（重要）

- 半陰的 Euler はバネで `k·dt²/m ≳ 4` 付近から発散する（`dt=1/60`)。対策:
  1. **k の上限を caps で制限**（例 `springKMax`、初期 ~50, 質量1で安全）。
  2. **減衰 `damping`** を既定で少量入れて振動を安定化（教育的にも「実際のバネは減衰する」）。
  3. それでも硬い系が必要なら `step` 内**サブステップ**（dt をN分割してバネ＋積分のみ複数回）を
     オプション化。`FIXED_DT` 自体は変えない。
- 着手時に「k スイープで発散しない上限」を `world.test.ts` で確認してから caps を決める。

### スキーマ / バリデーション（`stages/schema.ts`）

- `validateStageData` に `springs` 配列の検証（任意）: 各要素 `type==='spring'`、`a`/`b` が
  `{body:string}` か `{anchor:Vec2}`、`k`/`restLength` 数値、`damping` 任意数値。
- `body` 参照先 id が `balls` に存在するか（dangling 参照を弾く）も検証すると親切。

### エディタ（`editor/`）

- ツールバー「バネ」→ `newSpring`。**2クリックで両端を指定**（ボール or 背景＝アンカー）。
- 描画: 既存の renderer に**ジグザグ線**でバネを描く（`drawSpring`）。両端追従。
- `BodyInspector`: バネ選択時に k/restLength/damping 欄、両端の付け替え。
- これは矩形系の汎用 move/resize では扱えない（端点が他ボディ参照）ので**専用の選択/ドラッグ**が要る
  （新規ロジック。ウェイポイント等より重い editor 作業）。
- solver: バネがあるステージは初期条件次第で挙動が大きく変わる。掃引はそのまま（バネは固定構造、
  振るのは既存の重力/摩擦/位置/初速/質量/k）。k を編集レバーにするなら掃引次元へ。

### 編集レバー k（フェーズ2連携）

- per-body 編集の枠組み（フェーズ2）を**コネクタにも拡張**: `selectedConnectorId` ＋ k スライダー。
  `EditableKey` に `'springK'` 追加、`caps.springKMax`、`resolveEditable`、reward 解放。

---

## チケット分割

### T5.1 — Spring 型 ＋ 力生成 ＋ 弾性PE（エンジン）
- `types.ts` Spring/SpringEnd/World.springs、`forces.ts` バネ力配分＋`springPotentialEnergy`、
  `world.ts` step に組込（damping 含む）。
- **AC**: `world.test.ts` で（a）アンカー吊り下げの単振動が一定周期 `T=2π√(m/k)` 近傍、
  （b）エネルギー（ke+pe+elasticPE）が減衰0でほぼ保存、（c）k スイープで発散しない上限の確認。

### T5.2 — スキーマ/シリアライズ
- `StageData.springs`、`validateStageData` 検証（型＋dangling 参照）、`defineStage`/`buildWorld` clone。
- **AC**: `schema.test.ts` に受理/拒否（不正な端点・非数値 k・存在しない body 参照）。

### T5.3 — 描画（ジグザグ）
- `renderer.ts drawSpring`、両端追従、選択ハイライト。
- **AC**: screenshot でバネが両端に張られ、伸縮で見た目が変わる。

### T5.4 — エディタ（バネツール＋インスペクタ）
- `newSpring`、2クリック配置、端点ドラッグ、`BodyInspector` の k/restLength/damping 欄。
- **AC**: `editor.test.ts` に Spring factory が valid・toJson 往復・buildWorld で step 可能。

### T5.5 — エネルギー可視化連携（フェーズ4後）
- 弾性PE を `Sample.elasticPE` に、バネ力を `appliedForces` に。エネルギー内訳グラフに弾性が積まれる。

### T5.6 — k 編集レバー ＋ デモステージ
- `EditableKey:'springK'`・caps・reward・solver 掃引。
- デモ: バネカタパルトでゲート/帯ゴールへ（k や引き量で初速が決まる）／単振動で帯ゴール。
  `stages.test.ts` 更新。

---

## スコープ外 / 注意
- ロープ/剛体棒（伸びない拘束）は本フェーズ外（拘束ソルバが別物）。振り子は「硬めバネ＋減衰」で
  近似可能だが、厳密な等長拘束が要るならフェーズ6以降の別チケットに。
- バネ同士の連結（多体バネ）は配分ロジックがそのまま効くが、安定性のため k 上限と damping を守る。
- 回転は無し（バネは質点間の中心力として扱う）。
