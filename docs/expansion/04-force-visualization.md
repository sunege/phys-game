# フェーズ4: 力の可視化拡充（自由体図）＋ エネルギー内訳グラフ

> **✅ 実装済み（2026-06-14）**。T4.1–T4.5 完了。`Ball.appliedForces: AppliedForce[]`（kind付き力リスト）を
> `step` が毎フレーム再構築（gravity/drag は生成器、normal/friction は `resolveContactVelocity`、contact は
> `resolveBallPair` が push＝表示専用・運動に非干渉で決定論不変）。`forces.netForce`/`dissipatedPower`。
> `overlays.drawFreeBody`（各力を色分け矢印＋合力）＋`drawForceLegend`（色凡例）。`renderer` の force オーバーレイ
> を FBD に差し替え。エネルギー: `Sample.elasticPE`(0)/`thermal`、`store.tick` が `dissipatedPower·dt` を累積、
> `RealtimeChart` に「エネルギー内訳」積み上げモード（KE/PE/弾性/熱の Area, 総和=保存）＋`thermal`/`eTotal` 軸(Lv5)。
> CSS に力種ごとの色変数。計133テスト/lint/build green。詳細は CLAUDE.md「今後の拡張ロードマップ」。

**目的**: 力スコープを「重力＋摩擦」から**自由体図（Free Body Diagram）**へ拡張する。垂直抗力・
摩擦力（静止/動）・空気抵抗・バネ力・接触力を**成分ごとに色分け矢印＋合力**で描く。さらに
エネルギーを**運動/位置/弾性/熱の積み上げグラフ**で時系列表示し、保存則を可視化する。

**教育的価値**: 拘束力（垂直抗力・静止摩擦）の存在を「見える化」＝力の釣り合いの理解。
摩擦で散逸した熱を含めるとエネルギー保存（総和一定）が観測できる。

**依存**: フェーズ1（drag 力）。理想的にはフェーズ3（接触力）・フェーズ5（バネ力/弾性PE）の後だと
描く力が出揃うが、**重力＋垂直抗力＋摩擦だけでも単独で価値がある**ので1完了後に着手可。

---

## 現状の把握（着手前に読む）

- `engine/types.ts Ball`: `gravityForce`/`frictionForce`/`frictionRegime`（'none'|'static'|'kinetic'）を保持。
  **垂直抗力 `normalForce` は未記録**（接触応答で吸収しているが値を残していない）。
- `engine/collision.ts resolveContactVelocity`: 法線方向の侵入速度を吸収する際に垂直抗力相当の
  Δv を作っているが保存していない。摩擦力は `ball.frictionForce` に記録済み
  （static: 駆動相殺の `-m·Δv/dt`、kinetic: `-m·μ·N/m` 方向）。
- `render/overlays.ts`: `drawVector`（汎用矢印）、`drawVelocity`/`drawAcceleration`/`drawForces`
  （重力 `--color-vec-force` ＋摩擦 `--color-vec-friction` の2本）。CSS変数で色。
- `render/renderer.ts`: `観測Lv && overlayVisible` で各オーバーレイを gate。`OverlayKey =
  'velocity'|'acceleration'|'force'`。`OverlayToggles`（解放済みのみチップ）。
- `state/metrics.ts Sample`: `ke`（運動エネルギー）`pe`（位置エネルギー）を保持。
  `REALTIME_METRICS` に `ke`/`pe`（minLevel:5）。`forces.ts kineticEnergy/potentialEnergy`。
- グラフ: `RealtimeChart`（Recharts `LineChart`/`Line`）、軸 select、`ChartLightbox`。

---

## 設計

### 1. 力の記録を一般化（`engine`）

`Ball` の個別力フィールドを、**自由体図用の力リスト**に一般化する（後方互換のため当面は併存）:
```ts
export type ForceKind = 'gravity' | 'normal' | 'friction' | 'drag' | 'spring' | 'contact'
export interface AppliedForce { kind: ForceKind; vector: Vec2 }   // N
// Ball に追加（毎 step リセット→各所で push）
appliedForces?: AppliedForce[]
```
記録ポイント:
- 重力: `world.ts` の `gravityGen`（フェーズ1）→ `push({kind:'gravity', vector})`。
- 空気抵抗: `dragGen` → `push({kind:'drag', ...})`。
- **垂直抗力**（新規）: `resolveContactVelocity` で吸収した法線方向 Δv を `N = m·Δv_n/dt` として
  `push({kind:'normal', vector: scale(normal, N)})`。これが「拘束力の可視化」の本丸。
- 摩擦: 既存の `frictionForce` を `push({kind:'friction', ...})`。
- 接触（ボール同士, フェーズ3）: `resolveBallPair` のインパルス/dt を `push({kind:'contact', ...})`。
- バネ（フェーズ5）: 生成器で `push({kind:'spring', ...})`。

**決定論**: 記録は副作用のみ、運動に影響しない。`appliedForces` は表示専用。

### 2. 自由体図の描画（`render/overlays.ts`）

```ts
// 力ごとに色分けして全部描く。合力（resultant）も別色＋やや太く。
const FORCE_COLOR: Record<ForceKind, string> = {
  gravity:'--color-vec-force', normal:'--color-vec-normal', friction:'--color-vec-friction',
  drag:'--color-vec-drag', spring:'--color-vec-spring', contact:'--color-vec-contact',
}
export function drawFreeBody(ctx, cam, ball) {
  for (const f of ball.appliedForces ?? []) drawVector(ctx, cam, ball.position, f.vector, pxPerN, css(FORCE_COLOR[f.kind]))
  const net = (ball.appliedForces ?? []).reduce((s,f)=>add(s,f.vector), vec(0,0))
  drawVector(ctx, cam, ball.position, net, pxPerN, css('--color-vec-net'))   // 合力
}
```
- `drawForces` を `drawFreeBody` に置換（Lv4 force オーバーレイの中身を差し替え）。
- 凡例: canvas 隅に色↔力種の小凡例（任意。`OverlayToggles` 付近）。
- CSS 変数（`--color-vec-normal` 等）を `index.css`/テーマに追加。

### 3. エネルギー内訳グラフ（`state` ＋ `RealtimeChart`）

- `Sample` に `elasticPE`（バネ、フェーズ5まで 0）と `thermal`（累積摩擦散逸熱）を追加。
  - `thermal`: `store.tick` で `Σ |frictionForce·v|·dt` を累積（散逸仕事）。あるいは
    `(ke+pe) の減少分` から逆算でなく、摩擦力×すべり速度で積む方が物理的に正しい。
  - `total = ke + pe + elasticPE + thermal`（摩擦が無ければ ke+pe 一定、有ればこの total が一定）。
- `RealtimeChart` に**エネルギーモード**を追加: 軸 select で「エネルギー内訳」を選ぶと
  Recharts の `Area`（`stackId` 共有）で ke/pe/elasticPE/thermal を積み上げ、total の水平線で保存を見せる。
  - 既存の Line モードと排他のトグル。`ChartLightbox` でも同じ描画を再利用（chart 切り出し済み）。
- gate: エネルギー観測 Lv5。

---

## チケット分割

### T4.1 — 力記録の一般化（appliedForces）
- `Ball.appliedForces` 追加、`world.ts`/`collision.ts` の各所で push。`gravityForce`/`frictionForce` は
  当面残す（既存テスト/コードの互換）。
- **AC**: `world.test.ts` に「平地静止で normal force ≈ m·g（上向き）」「合力 ≈ 0」テスト。

### T4.2 — 垂直抗力の算出
- `resolveContactVelocity` で吸収した法線 Δv から N を計算し記録。斜面では法線方向に `m·g·cosθ` 相当。
- **AC**: 斜面静止で `|normalForce| ≈ m·g·cosθ`、摩擦 static と合力 0 を検証。

### T4.3 — 自由体図の描画
- `drawFreeBody` 実装、`drawForces` 置換、CSS 色追加、（任意）凡例。
- **AC**: screenshot で重力/垂直抗力/摩擦/合力が色分け表示（斜面静止・斜面滑走・落下中）。

### T4.4 — エネルギー内訳グラフ
- `Sample.elasticPE/thermal`、`store.tick` の thermal 累積、`RealtimeChart` のエネルギーモード（Area 積み上げ）。
- **AC**: 摩擦ありステージで thermal が増え total が一定（テスト＋目視）。摩擦無しで ke+pe 一定。

### T4.5 — デモ/横展開
- 既存の摩擦ステージ（S4/S5）でエネルギー内訳が映えることを確認。新規ステージは必須でない
  （観測の拡充が主目的）。`CLAUDE.md` の力スコープ記述を更新。

---

## スコープ外 / 注意
- 合力と各成分を同時に描くと密になりがち→ `OverlayToggles` を力種ごとに細分する案もあるが、最初は
  「force オーバーレイ ON で全部＋合力」で十分。細分は後で。
- thermal は近似（数値積分）。厳密なエネルギー監査ではなく「散逸が見える」教育目的。
- バネ力/弾性PE/接触力の表示はフェーズ5/3が入ってから自然に増える（`appliedForces`/`elasticPE` は
  それらが push/算出するだけ）。本フェーズで器を作っておく。
