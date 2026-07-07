import { isAdjustableSlope, slopeAngleDeg, type ArcConnection, type ConstantForce, type FieldOscillation, type Rope, type RopePoint, type Slope, type SpringEnd, type Spring, type Vec2 } from '@/engine'
import { PER_BALL_EDITABLE_KEYS, type BallSpec, type PerBallEditableKey, type StageData } from '@/stages'
import { Button } from '@/components/ui/button'
import {
  addRopePulley,
  disconnectArcEndpoint,
  moveRopePulley,
  removeRopePulley,
  setRopePulley,
  swapArcConnections,
  toggleArcConnEdge,
  type Selection,
} from './doc'
import { Checkbox, NumberField, Row, Section, Select, TextField, Vec2Field } from './fields'

interface Props {
  doc: StageData
  selection: Selection
  onChange: (next: StageData) => void
  onDelete: () => void
  /** Arm the canvas to pick a wall/slope anchor for this arc end (tangent connect). */
  onArmConnect?: (end: 'a' | 'b') => void
}

export function BodyInspector({ doc, selection, onChange, onDelete, onArmConnect }: Props) {
  if (!selection) {
    return <p className="text-xs text-muted-foreground">キャンバスのオブジェクトをクリックして選択</p>
  }

  if (selection.kind === 'ball') {
    const ball = doc.balls[selection.index]
    if (!ball) return null
    const set = (patch: Partial<BallSpec>) => {
      const balls = doc.balls.slice()
      balls[selection.index] = { ...ball, ...patch }
      onChange({ ...doc, balls })
    }
    const canDelete = doc.balls.length > 1
    return (
      <Section title={`ボール: ${ball.id ?? selection.index}`}>
        <Row label="id">
          <TextField value={ball.id ?? ''} onChange={(id) => set({ id })} className="w-28" />
        </Row>
        <Row label="位置 (x, y)">
          <Vec2Field value={ball.position} onChange={(position) => set({ position })} />
        </Row>
        <Row label="半径">
          <NumberField value={ball.radius ?? 0.25} step={0.05} onChange={(radius) => set({ radius })} />
        </Row>
        <OptionalNumber
          label="反発"
          step={0.05}
          value={ball.restitution}
          fallback={0.3}
          onChange={(restitution) => set({ restitution })}
        />
        <OptionalNumber
          label="摩擦 μ"
          step={0.05}
          value={ball.friction}
          fallback={doc.initialParams.friction}
          onChange={(friction) => set({ friction })}
        />
        <OptionalNumber
          label="質量"
          step={0.1}
          value={ball.mass}
          fallback={1}
          onChange={(mass) => set({ mass })}
        />
        <OptionalNumber
          label="電荷 q"
          step={0.5}
          value={ball.charge}
          fallback={0}
          onChange={(charge) => set({ charge })}
        />
        <OptionalVec2
          label="初速度"
          value={ball.velocity}
          fallback={{ x: 0, y: 0 }}
          onChange={(velocity) => set({ velocity })}
        />
        <PerBallLockRow
          locked={ball.lockedEditable ?? []}
          onChange={(lockedEditable) => set({ lockedEditable: lockedEditable.length ? lockedEditable : undefined })}
        />
        <div className="mt-1 border-t pt-1.5">
          <Checkbox
            checked={ball.hideAnnotations !== true}
            onChange={(show) => set({ hideAnnotations: show ? undefined : true })}
            label="情報表示（ラベル・ベクトル）"
          />
        </div>
        <DeleteRow canDelete={canDelete} onDelete={onDelete} hint={canDelete ? '' : 'ボールは最低1個必要'} />
      </Section>
    )
  }

  if (selection.kind === 'spring') {
    const sp = doc.springs?.[selection.index]
    if (!sp) return null
    const set = (patch: Partial<Spring>) => {
      const springs = (doc.springs ?? []).slice()
      springs[selection.index] = { ...sp, ...patch }
      onChange({ ...doc, springs })
    }
    const ballIds = doc.balls.map((b, i) => b.id ?? `ball${i}`)
    return (
      <Section title={`バネ: ${sp.id}`}>
        <Row label="id">
          <TextField value={sp.id} onChange={(id) => set({ id })} className="w-28" />
        </Row>
        <SpringEndField label="端 A" end={sp.a} ballIds={ballIds} onChange={(a) => set({ a })} />
        <SpringEndField label="端 B" end={sp.b} ballIds={ballIds} onChange={(b) => set({ b })} />
        <Row label="バネ定数 k">
          <NumberField value={sp.k} step={0.5} onChange={(k) => set({ k })} />
        </Row>
        <Row label="自然長">
          <NumberField value={sp.restLength} step={0.1} onChange={(restLength) => set({ restLength })} />
        </Row>
        <Checkbox
          checked={!sp.lockStretch}
          onChange={(allow) => set({ lockStretch: allow ? undefined : true })}
          label="アンカーを動かせる（伸び縮みを編集可）"
        />
        <OptionalNumber
          label="減衰"
          step={0.1}
          value={sp.damping}
          fallback={0.5}
          onChange={(damping) => set({ damping })}
        />
        <DeleteRow canDelete onDelete={onDelete} hint="" />
      </Section>
    )
  }

  if (selection.kind === 'rope') {
    const r = doc.ropes?.[selection.index]
    if (!r) return null
    const replace = (next: Rope) => {
      const ropes = (doc.ropes ?? []).slice()
      ropes[selection.index] = next
      onChange({ ...doc, ropes })
    }
    const set = (patch: Partial<Rope>) => replace({ ...r, ...patch })
    const ballIds = doc.balls.map((b, i) => b.id ?? `ball${i}`)
    return (
      <Section title={`${r.rigid ? '棒' : 'ロープ'}: ${r.id}`}>
        <Row label="id">
          <TextField value={r.id} onChange={(id) => set({ id })} className="w-28" />
        </Row>
        <Checkbox
          checked={!!r.rigid}
          onChange={(rigid) => set({ rigid: rigid || undefined })}
          label="剛体（棒・伸び縮みしない）"
        />
        <SpringEndField label="端 A" end={r.a} ballIds={ballIds} onChange={(a) => set({ a })} />
        <SpringEndField label="端 B" end={r.b} ballIds={ballIds} onChange={(b) => set({ b })} />
        <Row label="長さ L">
          <NumberField value={r.length} step={0.1} onChange={(length) => set({ length })} />
        </Row>
        <OptionalNumber
          label="破断張力 (N)"
          step={1}
          value={r.breakTension}
          fallback={20}
          onChange={(breakTension) => set({ breakTension })}
        />
        <PulleyList
          pulleys={r.pulleys ?? []}
          ballIds={ballIds}
          onAdd={() => replace(addRopePulley(r, { ...doc.camera.center }))}
          onMove={(i, pt) => replace(moveRopePulley(r, i, pt))}
          onRemove={(i) => replace(removeRopePulley(r, i))}
          onSetBody={(i, ballId) =>
            replace(setRopePulley(r, i, ballId ? { body: ballId } : { ...doc.camera.center }))
          }
        />
        <DeleteRow canDelete onDelete={onDelete} hint="" />
      </Section>
    )
  }

  if (selection.kind === 'constantForce') {
    const cf = doc.constantForces?.[selection.index]
    if (!cf) return null
    const set = (patch: Partial<ConstantForce>) => {
      const cforces = (doc.constantForces ?? []).slice()
      cforces[selection.index] = { ...cf, ...patch }
      onChange({ ...doc, constantForces: cforces })
    }
    // Edit the pull as magnitude + direction (the data stores a force vector). The
    // angle is held when only the magnitude changes and vice-versa, so each field is
    // an independent lever.
    const mag = Math.hypot(cf.force.x, cf.force.y)
    const ang = Math.atan2(cf.force.y, cf.force.x)
    const toDeg = (r: number) => Math.round(((r * 180) / Math.PI) * 10) / 10
    const toRad = (d: number) => (d * Math.PI) / 180
    const ballIds = doc.balls.map((b, i) => b.id ?? `ball${i}`)
    return (
      <Section title={`定力装置: ${cf.id}`}>
        <Row label="id">
          <TextField value={cf.id} onChange={(id) => set({ id })} className="w-28" />
        </Row>
        <Row label="対象ボディ">
          <Select<string>
            value={cf.body}
            options={ballIds.map((id) => ({ value: id, label: id }))}
            onChange={(body) => set({ body })}
          />
        </Row>
        <Row label="大きさ F (N)">
          <NumberField
            value={Math.round(mag * 100) / 100}
            step={1}
            onChange={(m) => set({ force: { x: m * Math.cos(ang), y: m * Math.sin(ang) } })}
          />
        </Row>
        <Row label="向き θ (°)">
          <NumberField
            value={toDeg(ang)}
            step={5}
            min={-180}
            max={180}
            onChange={(d) => set({ force: { x: mag * Math.cos(toRad(d)), y: mag * Math.sin(toRad(d)) } })}
          />
        </Row>
        <Checkbox
          checked={!cf.lockMagnitude}
          onChange={(allow) => set({ lockMagnitude: allow ? undefined : true })}
          label="大きさを編集できる（プレイヤー）"
        />
        <Checkbox
          checked={!cf.lockDirection}
          onChange={(allow) => set({ lockDirection: allow ? undefined : true })}
          label="向きを編集できる（プレイヤー）"
        />
        <DeleteRow
          canDelete
          onDelete={onDelete}
          hint="一定方向・一定の大きさで引く。力が一定なので a=F/m は質量で変わる"
        />
      </Section>
    )
  }

  const s = doc.statics[selection.index]
  if (!s) return null
  const setStatic = (body: StageData['statics'][number]) => {
    const statics = doc.statics.slice()
    statics[selection.index] = body
    onChange({ ...doc, statics })
  }

  if (s.type === 'slope') {
    const adjustable = isAdjustableSlope(s)
    // Enabling makes the slope player-adjustable: pin end a by default and bracket the
    // current angle by ±45°. Disabling strips all three meta fields back to a fixed slope.
    const setAdjustable = (on: boolean) => {
      if (!on) {
        const next: Slope = { ...s }
        delete next.pivot
        delete next.minAngleDeg
        delete next.maxAngleDeg
        setStatic(next)
        return
      }
      const ang = Math.round((Math.atan2(s.b.y - s.a.y, s.b.x - s.a.x) * 180) / Math.PI)
      setStatic({
        ...s,
        pivot: s.pivot ?? 'a',
        minAngleDeg: s.minAngleDeg ?? Math.max(-180, ang - 45),
        maxAngleDeg: s.maxAngleDeg ?? Math.min(180, ang + 45),
      })
    }
    return (
      <Section title={`斜面: ${s.id}`}>
        <Row label="id">
          <TextField value={s.id} onChange={(id) => setStatic({ ...s, id })} className="w-28" />
        </Row>
        <Row label="端点 a (x, y)">
          <Vec2Field value={s.a} onChange={(a) => setStatic({ ...s, a })} />
        </Row>
        <Row label="端点 b (x, y)">
          <Vec2Field value={s.b} onChange={(b) => setStatic({ ...s, b })} />
        </Row>
        <Row label="角度可変（プレイヤー）">
          <Checkbox label="" checked={adjustable} onChange={setAdjustable} />
        </Row>
        {adjustable && (
          <>
            <Row label="アンカー端（固定点）">
              <Select
                value={s.pivot ?? 'a'}
                options={[
                  { value: 'a', label: '端点 a' },
                  { value: 'b', label: '端点 b' },
                ]}
                onChange={(pivot) => setStatic({ ...s, pivot })}
              />
            </Row>
            <Row label="現在の角度">
              <span className="text-xs text-muted-foreground">{Math.round(slopeAngleDeg(s))}°（水平から）</span>
            </Row>
            <Row label="最小角 (°)">
              <NumberField value={s.minAngleDeg ?? 0} step={5} onChange={(minAngleDeg) => setStatic({ ...s, minAngleDeg })} />
            </Row>
            <Row label="最大角 (°)">
              <NumberField value={s.maxAngleDeg ?? 0} step={5} onChange={(maxAngleDeg) => setStatic({ ...s, maxAngleDeg })} />
            </Row>
          </>
        )}
        <DeleteRow
          canDelete
          onDelete={onDelete}
          hint="角度可変にすると、固定端を中心に長さそのままで傾きを変えられる（オブジェクト依存・常に解放）。マークの出る端がアンカー"
        />
      </Section>
    )
  }

  if (s.type === 'attractor') {
    return (
      <Section title={`アトラクタ: ${s.id}`}>
        <Row label="id">
          <TextField value={s.id} onChange={(id) => setStatic({ ...s, id })} className="w-28" />
        </Row>
        <Row label="位置 (x, y)">
          <Vec2Field value={s.position} onChange={(position) => setStatic({ ...s, position })} />
        </Row>
        <Row label="引力 gm">
          <NumberField value={s.gm} step={1} onChange={(gm) => setStatic({ ...s, gm })} />
        </Row>
        <OptionalNumber
          label="表面半径 (衝突)"
          step={0.1}
          value={s.surfaceRadius}
          fallback={0.5}
          onChange={(surfaceRadius) => setStatic({ ...s, surfaceRadius })}
        />
        <OptionalNumber
          label="ソフトニング"
          step={0.1}
          value={s.softening}
          fallback={0.5}
          onChange={(softening) => setStatic({ ...s, softening })}
        />
        <DeleteRow canDelete onDelete={onDelete} hint="" />
      </Section>
    )
  }

  if (s.type === 'fluid') {
    return (
      <Section title={`流体: ${s.id}`}>
        <Row label="id">
          <TextField value={s.id} onChange={(id) => setStatic({ ...s, id })} className="w-28" />
        </Row>
        <Row label="位置 (x, y)">
          <Vec2Field value={s.position} onChange={(position) => setStatic({ ...s, position })} />
        </Row>
        <Row label="半サイズ (x, y)">
          <Vec2Field value={s.half} step={0.05} onChange={(half) => setStatic({ ...s, half })} />
        </Row>
        <Row label="密度 ρ">
          <NumberField value={s.density} step={0.5} onChange={(density) => setStatic({ ...s, density })} />
        </Row>
        <Row label="抵抗">
          <NumberField value={s.drag} step={0.5} onChange={(drag) => setStatic({ ...s, drag })} />
        </Row>
        <DeleteRow canDelete onDelete={onDelete} hint="" />
      </Section>
    )
  }

  if (s.type === 'field') {
    // Phase lives as radians in the data but edits as degrees here.
    const toDeg = (r: number) => Math.round(((r * 180) / Math.PI) * 10) / 10
    const toRad = (d: number) => (d * Math.PI) / 180
    const osc = s.oscillation
    const wave: 'none' | 'sine' | 'square' = osc ? osc.waveform : 'none'
    const setOsc = (next: FieldOscillation | undefined) => setStatic({ ...s, oscillation: next })
    return (
      <Section title={`電磁場ゾーン: ${s.id}`}>
        <Row label="id">
          <TextField value={s.id} onChange={(id) => setStatic({ ...s, id })} className="w-28" />
        </Row>
        <Row label="位置 (x, y)">
          <Vec2Field value={s.position} onChange={(position) => setStatic({ ...s, position })} />
        </Row>
        <Row label="半サイズ (x, y)">
          <Vec2Field value={s.half} step={0.05} onChange={(half) => setStatic({ ...s, half })} />
        </Row>
        <Row label="電場 E (x, y)">
          <Vec2Field
            value={s.electricField ?? { x: 0, y: 0 }}
            step={0.5}
            onChange={(e) => setStatic({ ...s, electricField: e.x || e.y ? e : undefined })}
          />
        </Row>
        <Row label="磁場 Bz">
          <NumberField
            value={s.magneticField ?? 0}
            step={0.5}
            onChange={(b) => setStatic({ ...s, magneticField: b || undefined })}
          />
        </Row>
        <Row label="時間変化">
          <Select
            value={wave}
            options={[
              { value: 'none', label: 'なし (一定)' },
              { value: 'sine', label: '正弦波' },
              { value: 'square', label: '矩形波' },
            ]}
            onChange={(w) =>
              setOsc(
                w === 'none'
                  ? undefined
                  : { waveform: w, frequency: osc?.frequency ?? 1, phase: osc?.phase ?? 0 },
              )
            }
          />
        </Row>
        {osc && (
          <>
            <Row label="周波数 f (Hz)">
              <NumberField
                value={osc.frequency}
                step={0.1}
                onChange={(frequency) => setOsc({ ...osc, frequency })}
              />
            </Row>
            <Row label="初期位相 (°)">
              <NumberField
                value={toDeg(osc.phase)}
                step={5}
                onChange={(d) => setOsc({ ...osc, phase: toRad(d) })}
              />
            </Row>
          </>
        )}
        <DeleteRow
          canDelete
          onDelete={onDelete}
          hint="荷電ボールだけに作用。サイクロトロン=一定Bのディー2枚＋振動Eの細いギャップ"
        />
      </Section>
    )
  }

  if (s.type === 'charge') {
    return (
      <Section title={`電荷: ${s.id}`}>
        <Row label="id">
          <TextField value={s.id} onChange={(id) => setStatic({ ...s, id })} className="w-28" />
        </Row>
        <Row label="位置 (x, y)">
          <Vec2Field value={s.position} onChange={(position) => setStatic({ ...s, position })} />
        </Row>
        <Row label="電荷 q (±)">
          <NumberField value={s.q} step={0.5} onChange={(q) => setStatic({ ...s, q })} />
        </Row>
        <OptionalNumber
          label="表面半径 (衝突)"
          step={0.1}
          value={s.surfaceRadius}
          fallback={0.5}
          onChange={(surfaceRadius) => setStatic({ ...s, surfaceRadius })}
        />
        <OptionalNumber
          label="ソフトニング"
          step={0.1}
          value={s.softening}
          fallback={0.5}
          onChange={(softening) => setStatic({ ...s, softening })}
        />
        <DeleteRow canDelete onDelete={onDelete} hint="" />
      </Section>
    )
  }

  if (s.type === 'arc') {
    // Angles live as radians in the data but edit as degrees here (CCW from +x).
    const toDeg = (r: number) => Math.round(((r * 180) / Math.PI) * 10) / 10
    const toRad = (d: number) => (d * Math.PI) / 180
    const conn = s.connect ?? {}
    const isPin = (c?: ArcConnection) => c != null && c.pin !== undefined
    // Radius is derived (locked) when both ends are connected and at least one is
    // pinned; only slide+slide (or 0–1 connections) keeps radius as a free lever.
    const radiusLocked = !!(conn.a && conn.b) && (isPin(conn.a) || isPin(conn.b))
    return (
      <Section title={`円弧: ${s.id}`}>
        <Row label="id">
          <TextField value={s.id} onChange={(id) => setStatic({ ...s, id })} className="w-28" />
        </Row>
        <Row label="中心 (x, y)">
          <Vec2Field value={s.position} onChange={(position) => setStatic({ ...s, position })} />
        </Row>
        <Row label="半径">
          {radiusLocked ? (
            <span className="text-xs text-muted-foreground">{s.radius.toFixed(2)}（接続から自動）</span>
          ) : (
            <NumberField value={s.radius} step={0.1} onChange={(radius) => setStatic({ ...s, radius })} />
          )}
        </Row>
        <Row label="開始角 (°)">
          <NumberField value={toDeg(s.startAngle)} step={5} onChange={(d) => setStatic({ ...s, startAngle: toRad(d) })} />
        </Row>
        <Row label="終了角 (°)">
          <NumberField value={toDeg(s.endAngle)} step={5} onChange={(d) => setStatic({ ...s, endAngle: toRad(d) })} />
        </Row>
        <Row label="凹面 (内側を転がる)">
          <Checkbox label="" checked={s.concave ?? false} onChange={(concave) => setStatic({ ...s, concave })} />
        </Row>
        <ArcConnectPanel
          conn={conn}
          onArm={onArmConnect}
          onDisconnect={(end) => onChange(disconnectArcEndpoint(doc, selection.index, end))}
          onSwap={() => onChange(swapArcConnections(doc, selection.index))}
          onToggleEdge={(end) => onChange(toggleArcConnEdge(doc, selection.index, end))}
        />
        <DeleteRow
          canDelete
          onDelete={onDelete}
          hint="壁/斜面に接続すると段差なく滑らかに繋がる。凹=谷/フィレット、凸=丘"
        />
      </Section>
    )
  }

  // wall | goal | hazard | waypoint — all rectangles.
  const rectTitle =
    s.type === 'goal'
      ? 'ゴール'
      : s.type === 'hazard'
        ? 'ハザード'
        : s.type === 'waypoint'
          ? 'ウェイポイント'
          : s.breakEnergy != null
            ? '壊れる壁'
            : '壁'
  return (
    <Section title={`${rectTitle}: ${s.id}`}>
      <Row label="id">
        <TextField value={s.id} onChange={(id) => setStatic({ ...s, id })} className="w-28" />
      </Row>
      <Row label="位置 (x, y)">
        <Vec2Field value={s.position} onChange={(position) => setStatic({ ...s, position })} />
      </Row>
      <Row label="半サイズ (x, y)">
        <Vec2Field value={s.half} step={0.05} onChange={(half) => setStatic({ ...s, half })} />
      </Row>
      {s.type === 'goal' && (
        <>
          <OptionalNumber
            label="最高速度 (v ≤)"
            step={0.1}
            value={s.maxSpeed}
            fallback={0.4}
            onChange={(maxSpeed) => setStatic({ ...s, maxSpeed })}
          />
          <OptionalNumber
            label="最低速度 (v ≥)"
            step={0.1}
            value={s.minSpeed}
            fallback={3}
            onChange={(minSpeed) => setStatic({ ...s, minSpeed })}
          />
          <OptionalNumber
            label="制限時間 (t ≤)"
            step={0.5}
            value={s.maxTime}
            fallback={5}
            onChange={(maxTime) => setStatic({ ...s, maxTime })}
          />
          <OptionalNumber
            label="最早到達 (t ≥)"
            step={0.5}
            value={s.minTime}
            fallback={2}
            onChange={(minTime) => setStatic({ ...s, minTime })}
          />
          {doc.balls.length > 1 && (
            <Row label="入れるボール">
              <div className="flex flex-col gap-1">
                <div className="flex flex-wrap gap-x-3 gap-y-1">
                  {doc.balls.map((b, i) => {
                    const id = b.id ?? `ball${i}`
                    const targets = s.targetBalls ?? []
                    return (
                      <Checkbox
                        key={id}
                        label={`ボール${i + 1}`}
                        checked={targets.includes(id)}
                        onChange={(on) => {
                          const next = on
                            ? [...targets, id]
                            : targets.filter((x) => x !== id)
                          // Empty list = no restriction, so drop the field entirely
                          // (keeps the default "any ball clears" + stays bit-invariant).
                          setStatic({ ...s, targetBalls: next.length ? next : undefined })
                        }}
                      />
                    )
                  })}
                </div>
                <span className="text-[11px] text-muted-foreground">
                  未選択なら、どのボールが入ってもクリア
                </span>
              </div>
            </Row>
          )}
        </>
      )}
      {s.type === 'wall' && (
        <OptionalNumber
          label="破壊エネルギー (J)"
          step={1}
          value={s.breakEnergy}
          fallback={20}
          onChange={(breakEnergy) => setStatic({ ...s, breakEnergy })}
        />
      )}
      {s.type === 'waypoint' && (
        <OptionalNumber
          label="通過順"
          step={1}
          value={s.order}
          fallback={1}
          onChange={(order) => setStatic({ ...s, order })}
        />
      )}
      <DeleteRow canDelete onDelete={onDelete} hint="" />
    </Section>
  )
}

const EDGE_LABEL: Record<ArcConnection['edge'], string> = {
  top: '上',
  bottom: '下',
  left: '左',
  right: '右',
  slope: '斜面',
}

function describeConn(c: ArcConnection): string {
  return `${c.host}・${c.pin !== undefined ? 'ピン' : 'スライド'}(${EDGE_LABEL[c.edge]})`
}

/**
 * Arc tangent-connection editor: each end (A=start angle, B=end angle) can attach
 * to a wall/slope so the arc meets it with no step/kink. "接続" arms the canvas to
 * pick an anchor; pinned wall-corner ends can flip their tangent edge ("接線切替");
 * with both ends connected "反転" flips to the complementary solution. "解除" drops
 * a connection. The actual geometry is solved in `doc.ts`.
 */
function ArcConnectPanel({
  conn,
  onArm,
  onDisconnect,
  onSwap,
  onToggleEdge,
}: {
  conn: { a?: ArcConnection; b?: ArcConnection }
  onArm?: (end: 'a' | 'b') => void
  onDisconnect: (end: 'a' | 'b') => void
  onSwap: () => void
  onToggleEdge: (end: 'a' | 'b') => void
}) {
  const row = (end: 'a' | 'b', label: string) => {
    const c = conn[end]
    const isWallPin = c != null && c.pin !== undefined && c.edge !== 'slope'
    return (
      <div className="flex flex-wrap items-center gap-1">
        <span className="w-20 shrink-0 text-xs text-muted-foreground">{label}</span>
        <span className="min-w-0 flex-1 truncate text-[11px]" title={c ? describeConn(c) : undefined}>
          {c ? describeConn(c) : '未接続'}
        </span>
        <Button size="sm" variant="outline" onClick={() => onArm?.(end)} disabled={!onArm}>
          {c ? '再接続' : '接続'}
        </Button>
        {isWallPin && (
          <Button size="sm" variant="outline" onClick={() => onToggleEdge(end)} title="接線エッジを切替">
            接線切替
          </Button>
        )}
        {c && (
          <Button size="sm" variant="outline" onClick={() => onDisconnect(end)}>
            解除
          </Button>
        )}
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-1 border-t pt-2">
      <span className="text-xs text-muted-foreground">接続（壁/斜面へ滑らかに・段差/折れ無し）</span>
      {row('a', '端点A(開始)')}
      {row('b', '端点B(終了)')}
      {conn.a && conn.b && (
        <Button size="sm" variant="outline" className="self-start" onClick={onSwap} title="解の側を反転">
          反転（解の側）
        </Button>
      )}
      <p className="text-[11px] text-muted-foreground">
        「接続」を押し、壁の角/斜面の端点（=ピン固定）かエッジ（=スライド）をクリック。
      </p>
    </div>
  )
}

const FIXED_OPT = '__fixed__'

/**
 * Editor for a rope's pulley points — the ordered points the rope threads through
 * (a → pulleys → b). Each point is either a **fixed** world point (a pinned pulley,
 * no mechanical advantage) or a **movable** pulley = a ball that carries the load
 * (the per-point select switches between them). Fixed points are also draggable
 * handles on the canvas; here they get numeric fields + per-point delete and an add
 * button. The inextensible length L must cover the whole taut path (sum of segments).
 */
function PulleyList({
  pulleys,
  ballIds,
  onAdd,
  onMove,
  onRemove,
  onSetBody,
}: {
  pulleys: RopePoint[]
  ballIds: string[]
  onAdd: () => void
  onMove: (index: number, point: Vec2) => void
  onRemove: (index: number) => void
  onSetBody: (index: number, ballId: string | null) => void
}) {
  return (
    <div className="flex flex-col gap-1 border-t pt-2">
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted-foreground">滑車 (経路順・点=固定/ボール=動滑車)</span>
        <Button size="sm" variant="outline" onClick={onAdd}>
          滑車を追加
        </Button>
      </div>
      {pulleys.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">
          滑車なし＝2点を直結する糸。追加すると糸がその点を通り、全経路長 ≤ L で張ります。
        </p>
      ) : (
        pulleys.map((pt, i) => (
          <Row key={i} label={`#${i + 1}`}>
            <Select<string>
              value={'body' in pt ? pt.body : FIXED_OPT}
              options={[
                { value: FIXED_OPT, label: '固定点' },
                ...ballIds.map((id) => ({ value: id, label: `動滑車: ${id}` })),
              ]}
              onChange={(v) => onSetBody(i, v === FIXED_OPT ? null : v)}
            />
            {'body' in pt ? null : <Vec2Field value={pt} onChange={(v) => onMove(i, v)} />}
            <Button size="sm" variant="outline" onClick={() => onRemove(i)}>
              ×
            </Button>
          </Row>
        ))
      )}
    </div>
  )
}

const ANCHOR_OPT = '__anchor__'

function SpringEndField({
  label,
  end,
  ballIds,
  onChange,
}: {
  label: string
  end: SpringEnd
  ballIds: string[]
  onChange: (e: SpringEnd) => void
}) {
  const isAnchor = 'anchor' in end
  return (
    <>
      <Row label={label}>
        <Select<string>
          value={isAnchor ? ANCHOR_OPT : end.body}
          options={[
            { value: ANCHOR_OPT, label: 'アンカー(固定点)' },
            ...ballIds.map((id) => ({ value: id, label: `ボール: ${id}` })),
          ]}
          onChange={(v) => onChange(v === ANCHOR_OPT ? { anchor: { x: 0, y: 0 } } : { body: v })}
        />
      </Row>
      {isAnchor && (
        <Row label="　位置 (x, y)">
          <Vec2Field value={end.anchor} onChange={(anchor) => onChange({ anchor })} />
        </Row>
      )}
    </>
  )
}

const PER_BALL_LOCK_LABEL: Record<PerBallEditableKey, string> = {
  initialPosition: '初期位置',
  initialVelocity: '初速度',
  mass: '質量',
  restitution: '反発',
  charge: '電荷',
}

/**
 * Per-ball editing locks: which per-body levers (initial position/velocity,
 * mass, restitution, charge) are forbidden for *this* ball, on top of the
 * stage-wide lock. A checked item is hidden from the in-game editor panel when
 * the ball is selected, so a multi-ball stage can fix one ball's setup while
 * leaving another's editable.
 */
function PerBallLockRow({
  locked,
  onChange,
}: {
  locked: PerBallEditableKey[]
  onChange: (next: PerBallEditableKey[]) => void
}) {
  return (
    <div className="flex flex-col gap-1 border-t pt-2">
      <span className="text-xs text-muted-foreground">編集ロック（このボールで禁止）</span>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {PER_BALL_EDITABLE_KEYS.map((k) => (
          <Checkbox
            key={k}
            label={PER_BALL_LOCK_LABEL[k]}
            checked={locked.includes(k)}
            onChange={(on) => onChange(on ? [...locked, k] : locked.filter((x) => x !== k))}
          />
        ))}
      </div>
      <span className="text-[11px] text-muted-foreground">
        チェックした項目は、このボールでは編集できません
      </span>
    </div>
  )
}

function OptionalNumber({
  label,
  value,
  fallback,
  step,
  onChange,
}: {
  label: string
  value: number | undefined
  fallback: number
  step?: number
  onChange: (v: number | undefined) => void
}) {
  return (
    <Row label={label}>
      <Checkbox
        label=""
        checked={value !== undefined}
        onChange={(on) => onChange(on ? fallback : undefined)}
      />
      {value !== undefined && <NumberField value={value} step={step} onChange={onChange} />}
    </Row>
  )
}

function OptionalVec2({
  label,
  value,
  fallback,
  onChange,
}: {
  label: string
  value: { x: number; y: number } | undefined
  fallback: { x: number; y: number }
  onChange: (v: { x: number; y: number } | undefined) => void
}) {
  return (
    <Row label={label}>
      <Checkbox
        label=""
        checked={value !== undefined}
        onChange={(on) => onChange(on ? fallback : undefined)}
      />
      {value !== undefined && <Vec2Field value={value} onChange={onChange} />}
    </Row>
  )
}

function DeleteRow({
  canDelete,
  onDelete,
  hint,
}: {
  canDelete: boolean
  onDelete: () => void
  hint: string
}) {
  return (
    <div className="flex items-center justify-between pt-1">
      <span className="text-xs text-muted-foreground">{hint}</span>
      <Button size="sm" variant="outline" disabled={!canDelete} onClick={onDelete}>
        削除
      </Button>
    </div>
  )
}
