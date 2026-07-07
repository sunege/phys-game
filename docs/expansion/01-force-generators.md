# フェーズ1: 力生成器の抽象化 ＋ 空気抵抗

> **✅ 実装済み（2026-06-13）**。T1.1–T1.6 完了。`forces.ts`=ForceGenerator/gravityGen/dragGen/FORCE_GENERATORS/
> netFieldForce、`world.ts step`=正味の場の力÷質量、`collision.resolveContactVelocity` 引数 appliedAccel、
> `WorldParams.drag?`、編集レバー `drag`（Editable/progress/store/EditorPanel/MetaForm/StatusPanel/metrics/solver）、
> デモ=S10「終端速度」（S9報酬で drag 解放）。計112テスト/lint/build green。詳細は CLAUDE.md「今後の拡張ロードマップ」。
> 注: drag の**自由体図ベクトル描画**はフェーズ4（appliedForces）に委譲＝本フェーズ未実装（速度グラフで終端速度を観測）。

**目的**: `engine/forces.ts` を「力生成器（ForceGenerator）」の集合として一般化し、`step` を
合力ベースに書き換える。最初の新しい力として**空気抵抗（drag）**を入れて抽象を実証する。
これ以降のバネ・中心力・浮力・クーロン力は全部「生成器を1つ足すだけ」になる（基盤フェーズ）。

**教育的価値**: 終端速度（重力と抵抗が釣り合う）／力の重ね合わせ。drag を上げると落下が頭打ちに
なるのを速度グラフで観測する。

**依存**: なし。**これ自体が 5/6 と 4 の前提**。

---

## 現状の把握（着手前に読む）

- `engine/forces.ts`: `gravityAccel(params): Vec2`（`vec(0, -G*gravityG)`、off で 0）、
  `gravityForce(ball, params)=scale(gravityAccel, mass)`、`kineticEnergy`、`potentialEnergy`。
- `engine/world.ts` `step`:
  - `const accel = gravityAccel(world.params)` を作り、各 ball で
    1. `ball.gravityForce = scale(accel, ball.mass)`、`ball.frictionForce = vec(0,0)`
    2. `ball.velocity = add(ball.velocity, scale(accel, dt))`（重力を速度へ）
    3. 移動前の接触応答 `resolveContactVelocity(ball, c.normal, accel, friction, dt)`
    4. 位置積分 → 5. 貫通補正 → 6. `ball.acceleration = (v - vStart)/dt`
  - **重要**: `resolveContactVelocity` は第3引数 `gravityAccel` から法線力 `N/m = -dot(gravityAccel, normal)`
    を計算している（`collision.ts` 199行目）。ここを「重力＋他の場の力の合成加速度」に差し替えるのが
    本フェーズの肝。
- `engine/types.ts` `WorldParams = { gravityG, gravityEnabled, friction }`。`Ball` は
  `gravityForce`/`frictionForce`/`frictionRegime` を保持。

---

## 設計

### 1. ForceGenerator 型と生成器の定義（`engine/forces.ts`）

```ts
// world 全体と対象 ball から、その ball に働く力(N)を返す純関数。
// 接触力（垂直抗力・摩擦・反発）は collision.ts が別途扱うので、ここでは
// “体積力/場の力” だけ（重力・空気抵抗・将来のバネ・中心力・浮力）。
export type ForceGenerator = (ball: Ball, world: World) => Vec2

export const gravityGen: ForceGenerator = (ball, world) =>
  scale(gravityAccel(world.params), ball.mass)         // F = m·g

// 線形抵抗 F = -b·v（半陰的Eulerで安定。終端速度 v_t = m·g / b）。
export const dragGen: ForceGenerator = (ball, world) => {
  const b = world.params.drag ?? 0
  return b > 0 ? scale(ball.velocity, -b) : vec(0, 0)
}

// step が回す既定リスト（フェーズ5/6でここに push される）。
export const FORCE_GENERATORS: ForceGenerator[] = [gravityGen, dragGen]
```

- **線形 drag を採用**（`F=-b·v`）。半陰的 Euler では `1 - b·dt/m > -1` の広い範囲で安定。
  二次抵抗 `F=-c|v|v` の方が現実的だが、教育目的では終端速度が見えれば十分なので線形で開始。
  必要なら後で `dragMode: 'linear'|'quadratic'` を足せる（任意）。
- `ForceGenerator` の引数は `(ball, world)`。`world` を渡すのは中心力（他ボディ位置）や
  ゾーン判定（フェーズ6）で必要になるため、最初から world 渡しにしておく。

### 2. WorldParams に drag を任意追加（`engine/types.ts`）

```ts
export interface WorldParams {
  gravityG: number
  gravityEnabled: boolean
  friction: number
  /** 空気抵抗係数 b (N·s/m)。線形抵抗 F=-b·v。省略/0 で抵抗なし。範囲 0–~2。 */
  drag?: number
}
```
任意フィールドなので既存 9 ステージの JSON / `DEFAULT_PARAMS` は無改修で通る。

### 3. step を合力ベースに（`engine/world.ts`）

各 ball について:
```ts
// 体積力/場の力の合計（接触力は含まない）。
let netForce = vec(0, 0)
for (const gen of FORCE_GENERATORS) netForce = add(netForce, gen(ball, world))
const appliedAccel = scale(netForce, 1 / ball.mass)   // 接触前の正味加速度

ball.gravityForce = gravityGen(ball, world)           // 力スコープ用に従来通り記録
// （drag等のFBD記録はフェーズ4で ball.appliedForces[] に一般化）

ball.velocity = add(ball.velocity, scale(appliedAccel, dt))   // 旧: gravity だけ
// 接触応答には appliedAccel を渡す（重力＋drag＋…の法線成分が摩擦の N に効く）
resolveContactVelocity(ball, c.normal, appliedAccel, friction, dt)
```
- `resolveContactVelocity` の引数名 `gravityAccel` を `appliedAccel` にリネーム（意味の明確化、
  挙動は重力のみ時と同一）。`collision.ts` の `Math.max(0, -dot(appliedAccel, normal))` はそのまま。
- 静止球は `velocity≈0` ⇒ `dragGen≈0` ⇒ `appliedAccel≈gravity` なので**既存の静止摩擦・反発・creep
  挙動は不変**。これを回帰テストで担保する（下記 T1.3）。

---

## チケット分割

### T1.1 — forces.ts に生成器抽象を導入（挙動不変リファクタ）
- `ForceGenerator` 型・`gravityGen`・`FORCE_GENERATORS=[gravityGen]`（drag はまだ）を追加。
- `gravityAccel`/`gravityForce` は残す（既存呼び出し: store の energy 計算等が使用）。
- **AC**: 既存テスト全 green（挙動不変）。`forces` の export が増えただけ。

### T1.2 — step を合力ベースに移行
- `world.ts` を上記「3.」に書き換え。`resolveContactVelocity` の引数リネーム
  （`collision.ts` のシグネチャと呼び出し2箇所）。
- **AC**: `world.test.ts`・`stages.test.ts` 全 green（重力のみなので数値完全一致のはず）。

### T1.3 — 空気抵抗 drag の追加
- `WorldParams.drag?` 追加、`dragGen` 実装、`FORCE_GENERATORS` に push。
- `schema.ts`: `initialParams` の任意 `drag` 数値検証。
- `state/store.ts`: `setDrag(b)` アクション（`applyParams` 経由）。
- `components/EditorPanel.tsx`: drag スライダー（editable.drag を gate、上限は当面定数 or caps）。
  ※ drag を編集レバー化するならフェーズ2の `EditableKey` 拡張に合流させる（レシピ⑤）。最小実装は
  「ステージが drag>0 を持つときだけ観測対象」でも可。判断は実装時に。
- `editor/MetaForm.tsx`: 初期 param に drag 欄。
- **AC**: drag を上げた落下が終端速度に収束（新テスト T1.5）。

### T1.4 — drag の編集UI/グラフ連動（任意・小）
- `state/metrics.ts` `RESULT_METRICS` に `drag`（`requiresEditable` を使うならフェーズ2後）。
- `editor/solver.ts`: drag を掃引次元に（粗い格子 `[0,0.2,0.5,1]`、COMBO_CAP 縮約に組込）。

### T1.5 — テスト
- `world.test.ts`:
  - **終端速度**: drag=b で十分長く落とすと `|vy| → m·g/b` に収束（`expect ... toBeCloseTo`）。
  - **重ね合わせ不変**: drag=0 のとき従来の自由落下と数値一致。
  - **静止保持不変**: 平地に静止した球が drag>0 でも creep しない・反発しない（既存静止テストに
    drag を足したケース）。

### T1.6 — デモステージ（終端速度）
- `stage10.json` 案: 高所から落として「速度 a–b m/s の帯」のゴール。drag 無し＝速すぎ、drag を
  上げる＝終端速度が帯に収まる、で解く。`stages.test.ts` に press-run 失敗＋drag 解の存在を追加。
- （観測Lv2 で速度が必須。requires は最終ステージにぶら下げる or 独立解放。実装時に既存チェーンと整合）。

---

## スコープ外 / 注意
- 二次抵抗・媒質ごとの抵抗（ゾーン）はフェーズ6（浮力/流体ゾーン）で扱う。ここは**グローバル drag** のみ。
- バネ/中心力の生成器はここでは入れない（型と仕組みだけ用意）。
- drag を観測「レベル」として増やさない（速度 Lv2 の中の現象）。
