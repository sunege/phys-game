# Physics Explorer

教育用サイエンスパズル。学習者が「観測能力」と「物理パラメータ編集能力」を獲得しながら
力学概念（位置・速度・加速度・重力・摩擦…電磁気・拘束まで）を体験的に理解する Web アプリ。要件は `要件.md`。

## コマンド

- `npm run dev` — 開発サーバ (Vite, port 5173)
- `npm run editor` — dev専用ステージエディタ（`/editor.html`、本番バンドル非対象）
- `npm run build` — 型チェック + 本番ビルド
- `npm test` — Vitest
- `npm run lint`

## アーキテクチャ

物理エンジンは React から完全に独立した純粋 TS（要件§13）。依存方向は一方向：
`engine → sim/state → render/components`。

> 各ファイルの詳細な物理導出（Plummer vs 厳密1/r²、ロープの Baumgarte solver、浮力の球冠積分、
> サイクロトロン half-kick など）はコード内コメントと memory `expansion-roadmap` が正。以下はナビ用の要約。

```
src/
  engine/      純粋TS物理。React/Canvas/Zustand非依存・決定論的。world.test.ts で検証
    vec.ts        2Dベクトル。世界座標は +y=上（物理慣習）。y反転は renderer のみ
    types.ts      Ball/Wall/Slope/Goal/Hazard/Waypoint/Attractor/FluidZone/Charge/Arc・
                  WorldParams(gravityG/gravityEnabled/friction/drag?/electricField?(一様電場E,F=qE)/
                  magneticField?(一様磁場Bz,ローレンツ力q·v×B))・World(reachedGoal/failed/failReason/
                  reachedWaypoints?/springs?/ropes?/time)・FIXED_DT=1/60・G=9.8。
                  Goal=速度ウィンドウ(minSpeed/maxSpeed)＋到達時間ウィンドウ(minTime/maxTime?・goalTimeOk で
                  別判定＝色feedbackに非干渉)。Wall.breakEnergy?=KEで壊れる壁(broken=実行時latch)。
                  Waypoint=順序ゲート(order)。Attractor/Charge=固定の中心力源(surfaceRadius?=固い表面＝厳密1/r²＋
                  表面到達でクラッシュ／softening?=表面無しレガシーPlummer)。FluidZone=浮力ゾーン(density/drag)。
                  Arc=円弧曲面(position=中心/radius/start〜endAngle/concave?＝凸=丘・凹=谷/ハーフパイプ・片面・
                  connect?={a?/b?:ArcConnection}=editor専用タンジェント接続メタ＝engine無視/optional絶対不変)。
                  Ball.charge?(per-bodyレバー)・appliedForces[]=自由体図用の力リスト(ForceKind=gravity/normal/
                  friction/drag/spring/contact/attractor/buoyancy/coulomb/electric/magnetic/tension/
                  inertial(慣性力=renderer のみが基準系で付与)・at?=作用点・毎step再構築の表示専用)。
                  Spring/Rope(SpringEnd={body}|{anchor}・Rope.pulleys?=RopePoint[]=Vec2固定滑車/{body}動滑車・
                  全経路長≤length で拘束・breakTension?・Rope.rigid?=剛体棒/ジョイント＝長さを厳密に保つ双方向拘束
                  ＝圧縮も抵抗・たるまない／無=tension-onlyロープで既存データ不変・直結のみ滑車非対応)。
    forces.ts     ForceGenerator=(ball,world)=>力(N) の集合(gravity/drag/attractor/coulomb/uniformElectric…
                  netFieldForce=Σ)。各場の PE(field/buoyancy/charge/uniformField=力の厳密な負勾配ゆえKE+PE保存)。
                  spring力/PE。magneticForce=ローレンツ(仕事0・FORCE_GENERATORS非登録＝step が回転で積分)。
                  dissipatedPower=摩擦/空気抵抗の散逸→熱。新しい力=生成器1個追加で step 不変(場の源は detect=null)。
    collision.ts  円vs壁(AABB)/斜面/円弧(circleVsArc・角度ゲート・片面)/円vs円(resolveBallPair=運動量保存
                  インパルス)。goalState(none/tooFast/tooSlow/satisfied)・ballInHazard/Waypoint・orderedWaypoints。
                  接触解決=反発(接近法線速度でゲート)＋クーロン摩擦(static/kinetic)・recordNormalForce が両パスで
                  法線力をFBD記録。resolveRopes=理想拘束(プレ更新geometry prePos・Baumgarte・tension/push-only・KE+PE保存。
                  rigid棒は solveRope の slack/push-only ゲートを外した双方向の長さ等式拘束＝引張+圧縮、他は共通)。
                  **resolveArcContacts=摩擦なし曲面を「向き(幾何=弦をサブステップ分割し面にシート＋接線へ)」と「速さ(=半陰的Euler
                  の影エネルギー H̃ を保存＝面の継ぎ目漏れ無し)」に分離して厳密化。高速/小半径でも張り付き接線離脱・長時間で無ドリフト。
                  急landingのみ restitution。world.ts が arcFieldAccel/arcPreVel を渡す。円弧無し world は bit不変(早期return)
                  ＝完全な導出はコード内コメント＋memory `expansion-roadmap`**。滑車=solvePulley(定滑車)/solveRopePath(動滑車=利得2:1)。
    world.ts      step(world,dt)=場の力÷質量で加速→(磁場あり: 半kick→厳密回転→半kick／無ければ1kickで bit一致)→
                  衝突解決(detect は wall/slope のみ・arc は resolveArcContacts で別解決。接線接続した円弧が「所有」する壁面は
                  detect が抑制＝段差の角キックや接線接合面での誤弾きを解消・スパン終端から壁が実面復帰・円弧無しは bit不変)→
                  ボール間衝突(O(n²))→ロープ/円弧拘束(prePos snapshot は ropes/arc 有り時のみ＝無ければ bit不変)→場の源の表面
                  クラッシュ(swept)→ハザード→ウェイポイント前進→ゴール判定。in-place mutate。各step冒頭で
                  appliedForces を gravity(+drag)で初期化し接触解決が push＝自由体図。
  sim/loop.ts    固定タイムステップ(accumulator+RAF・max5steps/frame)。getSpeed()で再生速度倍率を読み elapsed×speed で
                 積算＝各stepは常に FIXED_DT のまま(決定論不変)。スロー/早送りは消費step数だけ変える。
  state/store.ts Zustand。liveなworldをin-place更新(tick→advance)。observation/observationLevel/editable は
                 progress から導出。非永続UI状態: overlayVisible(trajectory既定ON)/forceView/realtime・resultAxis
                 (ステージ跨ぎ保持)/playbackSpeed/strobe/referenceFrameId(基準系)/scrubIndex/scrubMax/ruler/
                 protractor/sandbox。per-body初期条件=initialOverrides+selectedBallId(applyOverrideでmerge→
                 rebuild・idle限定、選択ボールの実効値を initialPosition/Velocity/Mass/Restitution/Charge にミラー)、
                 per-spring springOverrides・per-rope ropeOverrides・per-zone fieldZoneOverrides(クリック選択した場ゾーンの
                 E大きさ/B/波形/周波数/位相＝レバー fieldZone・領域サイズと E の向きは不変)。**クリアは run を止めず status'running'のまま cleared＋clearEffect(祝福
                 バースト)。初回クリア(非sandbox)だけ status='paused'＋pendingReward(buildRewardNotice=ライブ StageDef
                 から動的生成)→RewardNoticeモーダル、dismissで再開。ハザード/場の源クラッシュのみ status='failed'**。
                 エクストラ目標=finalizeTrial が新規達成を extraGoalFlash に集約(→トースト/ハイライト)。サンドボックス
                 (**進行度連動=獲得済み観測Lv/所持レバーを反映[god-mode廃止]・ただし lockedEditable は無視 sandboxEditable(def,progress)・
                 progression非書込**・内蔵エディタ sandboxEditing/sandboxData)・共有(loadSharedStage)・
                 最速採点(recordClearTime/lastClear)。world/liveSeries は view で select しない(getStateでpoll)。
  state/progress.ts Zustand+persist。プレイヤー所有の進行(clearedStages/observationLevel/editables/coins/caps/upgrades/bestTimes)。
                 **初期editables=initialPosition＋per-object(springK/ropeLength/fieldZone=デフォルト編集可)**。Upgrade=cap上限／
                 feature(観測/体験ツール)／object(サンドボックス配置)／**editable(レバー購入＝経済圏。解禁は config非依存で
                 requiredEditables から動的導出: teachingStagesFor/leverPurchasable/canonicalTeachingStage)**。buyUpgrade は boolean(購入確認用)・
                 ShopPanel は cap未解放/lever教えるステージ未クリアを非表示。コインはエクストラ目標＋初回クリア(reward.coins??DEFAULT_CLEAR_COINS)。
                 **resolveEditableStatus=editable/locked/hidden(必須レバー requiredEditables はそのステージで無償=requiredFree／lockedEditable は
                 hidden／initialPosition は positionRange 必須)・velocityLock で初速度片成分固定**。レバー解放区分の詳細は下記「新しい編集レバー」＋docs/expansion/08。
                 progression-chain.test.ts=データ駆動インバリアント(requires DAG/必須無償/レバー分類整合/購入レバーのアンカー/観測Lv)。
                 state系テストはライブ stage データから導出(報酬値をハードコードしない)。
  state/log.ts   TrialLog(試行ログ§10・per-ball balls[]・初期位置/初速度＋endVx/endVy=ゴール時の速度)。
  state/prediction.ts 予想採点(pathDeviation/gradePrediction・純TS)。
  state/metrics.ts Sample(per-step・per-ball・forces?=FBDスナップショット・運動量・thermal)。グラフ軸レジストリ
                 REALTIME/RESULT(観測Lv＋requiresEditableでgate・group別optgroup)・accumulatedTrials(dirty除外)。
                 pe=mgh＋各場のPE(KE+PE一定／磁場は仕事0でPE無し)・eTotal=KE+PE+弾性+熱(Lv5の保存可視化)。
  render/        Canvas2D。camera.ts(world↔screen)。renderer.ts=renderWorld(軌道/編集ハンドル/placementRange/
                 overlays/軌跡trails/ストロボ/スクラブゴースト/ものさし/分度器/5m目盛りグリッド/各staticの描画/
                 クリアバースト。Goal は速度＋時間ウィンドウのラベルをゴール近傍に積層表示)。overlays.ts=観測ベクトル
                 (速度=塗り/加速度=中抜き/力=FBD・drawFreeBody(components|resultant)・慣性力pseudo・ArrowStyle 太さ3段階・
                 角度ヘルパ acuteAngleFromHorizontalDeg/drawAngleFromHorizontal/protractor)。view.ts=ViewTransform
                 (zoom+pan をステージ既定frameに重ねる・両canvas共用)。
  stages/        data/*.json(StageData)→validateStageData(ロード時)→defineStage→id順 STAGES。**JSONを置くだけで新
                 ステージ**(import.meta.glob)。schema.ts=型＋defineStage(build/extraGoals.test生成)＋evalCondition＋
                 validateStageData＋GOAL_METRICS(range条件の対象＝編集レバー＋初期位置x/y＋初速度x/y＋ゴール速度の
                 大きさ/x/y)。ExtraGoalCondition=初速/重力/摩擦の≤≥・duration≤≥・range{metric,min?,max?}・and。
                 StageDef=観測Lv/lockedEditable/requiredEditables?/velocityLock?('x'|'y'=初速度の片成分ロック)/
                 positionRange?/requires(=解放gating・単一の親id)/order?(=マップ表示順キー・gatingと独立。
                 無=chainOrder位置にフォールバック＝既存データ不変)/reward/build()/extraGoals。
                 **displayOrder(STAGES)=order(小さい程前)優先・無ければchainOrder位置＝表示順。stageOrdinals/MapScreen/
                 StageSelector/PlayScreen/loadStageDatas が使用。isUnlocked は requires のみ＝1つの前提で複数解放(分岐)・
                 難ステージ飛ばし・root を任意位置に配置が可能**。getStageData(id)=raw clone・**emptyStage()=空ステージ雛形(@/stages 定義・@/editor/doc が再エクスポート＝store/editor 両方が import)**。share.ts=共有エンコード(base64url)。
  components/    App=view('map'|'play')router(起動時 ?stage= を decode→loadSharedStage)。**2026-07-03 UIリファクタ:
                 両画面ヘッダー=スリムなピル帯(ui/pill.tsx Pill＋ui/kebab-menu.tsx KebabMenu/MenuItem/useMenuClose=⋯メニュー)**。
                 MapScreen(スリムヘッダー[観測Lv→StatusPanel/コイン/ショップ/サンドボックス pill・リセットは⋯]＋薄い進捗バー＋
                 **つづきからヒーロー(displayOrder先頭の未クリア解放ステージ)＋StageMap=requires エッジを描くノードマップ
                 (スキルツリー型・両軸スクロール・「つぎはここ」ノードへ自動センタリング)**)。
                 **StageMap.tsx=trunk-based レイアウト(純TS・ライブラリ無し): サブ=非前提=必ず葉 という性質を利用し、最初のメイン子は
                 親と同列を垂直に継続(幹)・追加メイン子=右に新しい幹(分岐ルート)・サブ葉=親の±1,±2列に扇状、(depth,col)占有マップで
                 衝突は外側へシフト。孤立root(requires無&子無=未接続WIPステージ)は右側に2列クラスタで折返し。
                 エッジ=メイン実線indigo/サブ破線slate・クリア済みgreen・未解放faint。ノード=locked破線ゴースト/cleared緑✓/
                 isNext リング＋「つぎはここ」。凡例は左下オーバーレイ。旧StageCard.tsxは未使用(ロールバック用に温存)**。
                 ShopPanel=**右サイドシート(open/onClose を呼び出し側が所有・ヘッダーのショップ pill から開閉・Escで閉)**・
                 レバー/cap上限/ツール/配置object の節・lever は教えるステージ未クリアで非表示・購入で PurchaseNotice モーダル。
                 PlayScreen(3カラム=ExperimentView 共有部品：**ChartsPanel=左グラフをタブ切替[リアルタイム/実験データ]＋折りたたみ
                 (両チャート mounted のまま hidden・rt-/res- key 不変・collapsed state は ExperimentView 持ち=grid template 連動)**＋
                 ExperimentCanvas＋**PlaybackDock=キャンバス下部のフローティング再生バー(実行/コマ送り/リセット/タイムライン/倍速/
                 予想/電卓＝旧 Controls+TimelineScrubber を統合。キャンバス内の左下ツール群・右下ヒントは bottom-[4.5rem] に退避)**＋
                 EditorPanel＋ExtraGoalsPanel/PredictionScore＋RewardNotice/ExtraGoalToast。旧 Controls は ImmersiveView が使用継続・
                 旧 TimelineScrubber は未使用(ロールバック用に温存)。sandbox時は
                 **authoring-first＝enterSandbox(id?) は 編集 モードで開く(id無=新規 emptyStage/id有=そのステージをベース)**。ヘッダ右に
                 sandbox 専用クラスタ[ショップ pill/✏️編集⇄▶実験 トグル/⋯メニュー=新規作成/JSON書出/JSON読込(ファイル入出力は
                 PlayScreen が stageDoc 上で実行)/ベースを選ぶ select(chainOrder STAGES→enterSandbox(id))]＝コインは非sandbox のみ。本体は
                 ✏️編集/▶実験で SandboxEditor⇄ExperimentView＝SandboxEditor はオブジェクト配置(progression-gate AddButton)＋
                 aside(w-96) タブ[選択中の物体=BodyInspector|ステージ設定=MetaForm scope='sandbox'(メタ/初期param/lockedEditable/
                 positionRange・進行系reward/requires/requiredEditables は非表示)])。ExperimentCanvas=RAFループ所有・初期条件ドラッグ・
                 ボール選択・OverlayToggles/CanvasViewTools・右クリック InspectPanel・実行で強制非表示。
                 EditorPanel=FineSlider群([−][slider][+]・上限は caps・初速度は velocityLock で片成分のみ表示・**未購入レバーは
                 LockedGroup=折りたたみ1行「ショップで増やせるパラメータ(n)」に集約・既定closed**)。
  editor/        dev専用GUI(editor.html 別エントリ・本番非対象、tsc は型検査)。EditorApp(追加ツール各種＋滑車/計測
                 ツール＋テスト実行＋🎮ゲームで実験=loadSharedStage)・EditorHome(グリッド＋挿入アフォーダンス＋
                 モード[↕並べ替え=order/🔗前提=requires をカードのプルダウンで直接設定/🗑削除])・
                 EditorCanvas(＋円弧タンジェント接続ツール pendingConnect=壁角/斜面端点クリックで端点をピン or エッジでスライド)・
                 doc.ts(useStageDoc undo/redo＋factory＋滑車/ロープヘルパ＋**円弧タンジェント接続solver**=両端を壁/斜面へ滑らかに繋ぐ
                 拘束をライブ再解決・段差/折れ無し・不可なら null・engine非依存メタ)・geometry.ts(hit/snap/rectFromCorners/distToArc＋接続solver用の純プリミティブ群)・
                 MetaForm(メタ/lockedEditable/requiredEditables/velocityLock/初期param/
                 range/reward・scope='full'|'sandbox'＝sandbox は進行系セクション[requiredEditables/requires/reward]を隠す・SandboxEditor が再利用)・BodyInspector・ExtraGoalEditor・SolverPanel・ExportPanel・fields.tsx・solver.ts(補助・
                 不正確)。Vite devプラグイン scripts/vite-plugin-pe.ts(/__pe__/* → tools/pe Python)で保存/削除/
                 ダッシュボード/ストア編集(StoreEditor=progression-config.json)。
```

### 重要な設計判断

- **60fps の物理/描画は React を経由しない**。`ExperimentCanvas` が単一 RAF ループを所有し
  `useGame.getState()` で imperative に step/render。React 再描画は observed スナップショット（パネルの数値）と
  UI state のみ。**world をコンポーネントで select しないこと**。
- **座標系**: 世界は +y 上・メートル。描画時のみ `camera.ts` で y を反転。落下 = vy 負で符号が直感的。
- **画面ナビ（拡大縮小/パン/リセット）は `render/view.ts` の `ViewTransform`(zoom+pan)** をステージ既定
  `CameraFrame` に重ねて実現。**ステージデータは不変**(navigateで camera を書き換えない)。ホイール=カーソル固定
  ズーム、右or背景左ドラッグ=パン、リセット=IDENTITY_VIEW。両 canvas が viewRef に保持し RAF で即反映。
  ゲーム側は stageId 切替で自動リセット。
- **step の順序が静止摩擦の肝**: ①重力→②*移動前*に速度レベルの接触応答→③位置積分→④貫通補正+反発。
  移動前に接触応答するので静止保持球は速度0のまま creep しない。接触検出は移動前パスのみ skin=`CONTACT_SKIN`(0.02m)。
- **反発は接近法線速度でゲート**(`RESTITUTION_SPEED_THRESHOLD`=0.5m/s)。閾値超＝衝突→restitution で反射、以下＝
  着地→法線速度を吸収。②移動前パスと④貫通補正で同一規則を使うのでフレーム位相に依存しない。閾値は g·dt≈0.33m/s 超に
  設定し静止球を衝突と誤認させない。
- **摩擦は静止/動の2状態**(`FrictionRegime`)。接線速度が μ·N/m·dt 以内なら static(接線速度を0・摩擦力=駆動力を
  相殺する分＝斜面では m·g·sinθ)、超えれば kinetic(μ·N/m·dt を逆向きに除去)。μ≥tanθ で完全静止。
- **加速度は正味値 Δv/dt** で記録(拘束・摩擦反映)。
- **決定論**: 同一入力 world+params → 同一出力(予想/リプレイの土台)。

### 開発上の要点

- **新ステージ = `src/stages/data/stageN.json` を置くだけ**(glob自動登録)。`npm run editor` のグリッドから作り
  「更新」で保存。**ステージ設計はユーザ所有＝作者が手でクリア確認する。per-stage の解テストは置かない**(再設計の
  たびに直すコストを排除)。**solver は補助・不正確**(解が出なくても正とは限らない)。`requiredEditables` の宣言は任意。
- **役割分担(2026-06-28)**: **ステージ構成・学習内容・テーマ・解の設計は作者(ユーザ)に一任**＝Claudeは勝手に
  ステージJSONの中身/学習意図を変えない(整ったら作者がレビュー依頼)。**Claudeの担当=ゲーム方向性変更の実装＋
  ステージ制作と経済圏把握を助けるツール群**。狙いは**ステージを作っていけば経済指標と解放レバー整合が自動チェック
  される**こと＝(a) `progression-chain.test.ts`=データ駆動インバリアント(購入レバーに教えるアンカー1つ＝requiredEditables・
  per-objectはデフォルト編集可・base∩購入は排他・必須レバーは無償 等を検証。lever解禁は requiredEditables から動的導出ゆえ config 非依存)、
  (b) pe ダッシュボードの収支レポート＋レバー解放マップ。整合が崩れたら作者に知らせる(=作者が curriculum を決める材料)。
- **ステージ赤テストは無視可**: `init.test.ts`/`progress.test.ts`/`progression-chain.test.ts` 等は特定ステージ
  データに依存する。作者がエディタでステージ構成や報酬チェーンを変更中は赤になりうる＝整え終わるまで無視してよい
  (物理エンジンの単体テストとは別カテゴリ)。**作者のステージ JSON を勝手に元へ戻さないこと**。
- **ステージの表示順(order)と解放(requires)は別物**。一覧は `displayOrder(STAGES)`(=`order` 優先・無ければ
  `chainOrder` 位置)で並び、解放は `requires`(単一の親id・`isUnlocked`)で決まる。**1つの前提で複数を解放(分岐)・
  難ステージ飛ばし・前提なし(root)を任意位置に配置が全部可能**。id は安定識別子。GUI(EditorHome)は
  **↕並べ替え=`order` のみ書換(`swapDisplayOrder`・gating不変)／🔗前提=各カードのプルダウンで `requires` を直接設定
  (なし=root も)／MetaForm も前提を select 化**。挿入=空 id を採番し `order` で位置決め(`orderForInsertBefore`・
  後続の requires 再リンクは廃止)/新規=`orderForAppend` で末尾 root/🗑削除=後続の requires を削除対象の前提へ付替
  ＋vite-plugin-pe(`pe.delete`)。報酬整合は検証しない(作者の設計判断)。**`order` 無指定なら `displayOrder===chainOrder`
  ＝既存データの並び不変**。
- **新しい力** = `forces.ts` に ForceGenerator 1個追加で step 不変(場の源は detect=null)。**新しい編集レバー** =
  Editable/EDITABLE_KEYS/resolveEditable/store/EditorPanel/StatusPanel/MetaForm/metrics/solver を gravity・drag
  (global) か mass・charge(per-body) か springK/ropeLength/fieldZone(per-object＝override Map＋selectedXId＋buildWorld 引数＋
  クリック選択) の同型で配線。**レバー解放区分(docs/expansion/08)**: ①**always-applicable**(重力以外のglobal/per-body=
  friction/drag/mass/charge/restitution/initialVelocity/electricField/magneticField)＝"教えるステージ"の `requiredEditables` で
  無償体験→クリア後ショップ購入で他ステージへ持込(経済圏=コインの主用途)。**per-bodyレバーは mass/charge と同型でアンカー必須**
  (反発係数restitutionも同様＝requiredEditablesに1ステージだけ載せる／無アンカーは整合テストが検出)。②**per-object**
  (springK/ropeLength/fieldZone)＝対応オブジェクトが無ければ無意味ゆえ解放ゲート不要＝**デフォルト編集可**(initialEditablesに含め、
  ステージの `lockedEditable`＋オブジェクト有無が唯一のゲート・経済圏外。バネの伸びはSpring.lockStretchで作者が制御)。③**重力制御**
  ＝終盤解禁・**0/OFF/反転はgod-tool**(通常レバーは min G>0・gravityEnabled固定で0/OFF不可)。**新レバーは①②③のどれかに分類して配線**。
  **Editable は exhaustive Record の網羅必須**(reward-notice の EDITABLE_INFO 等＝`tsc -b`(build)が漏れを検出・`tsc --noEmit`では出ない)。
  **既存ステージの bit 不変を必ず保つ**(新機能は「無ければ0/早期return」)。
- **グラフの罠**: 左2グラフは `key={`rt-${id}`}`/`key={`res-${id}`}` と別 prefix 必須(同 key だと片方消える)。
  RealtimeChart のポーリングは liveSeries を毎回 slice コピーで渡す(in-place 更新ゆえ同参照だと React が握りつぶす)。
  実行中にパラメータ変更した試行は dirty で蓄積除外。
- **永続化の罠**: Node24/jsdom の壊れた localStorage 対策で `workingStorage()` がプローブ失敗時メモリへフォールバック。
- **検証**: 物理・解の存在は単体テストで(headless preview は wall-clock 不可)。描画は `npm run dev`/`npm run editor`
  で目視(多くの描画関数は screenshot 未検証＝物理はテストで担保)。

## 現状

フェーズ1–7＋ロードマップ外追加(電磁気・糸ロープ/固定滑車/動滑車・アトラクタ/電荷の固い表面化・円弧 Arc・力トグル・
サンドボックス内エディタ・dev editor「ゲームで実験」・各種計測/観測ツール・初回クリア通知/エクストラ目標エフェクト 等)が**完了**。

**レバーショップ経済への転換中** (計画＝`docs/expansion/08-lever-shop-economy.md`・memory `lever-shop-economy-plan`)。
編集レバーをステージ報酬の自動解禁→**ショップ購入**へ移し、**クリア必須レバーはそのステージで無償**(購入と独立に可解)。
- **Phase 1 完了**: 購入化＋必須無償＋per-objデフォルト＋整合テスト再設計。レバー解禁は requiredEditables から動的導出。
- **Phase 2 完了**: pe ダッシュボードに収支レポート＋レバー解放マップ＋累積コイン曲線(`tools/petools/`)・報酬ルーブリック明文化。
  レバー価格は仮のまま据え置き(監視継続)・god-tool 商品は未登録。
- **次セッションはここから = Phase 3 (未着手)**: god-tool の本番ステージ注入UI(T8.11)・改変ランの best-time 除外(既存`dirty`流用 T8.12)・
  重力0/反転等の全体改変＋**保留中の重力0/OFF clamp**(min G>0・gravityEnabled固定 T8.13)・god-tool 価格確定(T8.14)。任意残=T8.10(エクストラ目標 suggests ヒント)。
  着手前に `docs/expansion/08` の Phase 3 節と memory を読む。

ステージは data/*.json・**作者所有で流動的**＝最新はエディタ/マップ参照(CLAUDE.md に個別ステージ列挙しない)。詳細な実装履歴は
memory `expansion-roadmap`＋`docs/expansion/`。**未着手(要望次第)**: 一様場の領域ゾーン版／UGC公開(Supabase, memory
`ugc-supabase-plan`)。回転剛体はスコープ外。

## スタック

Vite 8 / React 19 / TypeScript 6 / Tailwind v4 (`@tailwindcss/vite`) / shadcn-style UI
(`src/components/ui`) / Zustand 5 / Canvas2D / Recharts / Vitest。`@/*` → `src/*`。
Matter.js は使用禁止（要件§13）。
