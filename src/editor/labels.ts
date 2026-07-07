/** Editing-lever keys + Japanese labels, mirroring schema.ts EDITABLE_KEYS and
 *  petools/progression.py LEVER_LABELS. Used by the editor home/store screens. */
export const LEVER_KEYS = [
  'gravity', 'friction', 'drag', 'mass', 'restitution', 'charge',
  'springK', 'ropeLength', 'slopeAngle', 'electricField', 'magneticField',
  'initialPosition', 'initialVelocity',
] as const

export type LeverKey = (typeof LEVER_KEYS)[number]

export const LEVER_LABELS: Record<string, string> = {
  gravity: '重力', friction: '摩擦', drag: '空気抵抗', mass: '質量',
  restitution: '反発', charge: '電荷', springK: 'バネ定数', ropeLength: '糸の長さ',
  slopeAngle: '斜面の角度',
  electricField: '電場', magneticField: '磁場', fieldZone: '場ゾーン',
  initialPosition: '初期位置', initialVelocity: '初速度',
}

export const OBS_LABELS: Record<number, string> = {
  1: '位置', 2: '速度', 3: '加速度', 4: '力', 5: 'エネルギー',
}
