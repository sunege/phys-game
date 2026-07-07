import { validateStageData, type StageData } from './schema'

/**
 * Stage sharing (phase 7 B-2). A `StageData` is fully JSON-serializable, so a
 * stage can travel inside a URL: JSON → UTF-8 bytes → base64url. The receiving
 * game reads `?stage=` on load, decodes, validates with the same
 * `validateStageData` the editor uses, and opens it (in sandbox mode, so an
 * untrusted stage never writes to progression). Dependency-free — no compression
 * lib; stages are small enough that base64url JSON fits comfortably in a URL.
 */

/** URL query parameter that carries an encoded shared stage. */
export const SHARE_PARAM = 'stage'

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64UrlToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** Encode stage data into a compact, URL-safe token. */
export function encodeStageData(data: StageData): string {
  const json = JSON.stringify(data)
  return bytesToBase64Url(new TextEncoder().encode(json))
}

/** Decode a token back into validated stage data (throws on malformed input). */
export function decodeStageData(token: string): StageData {
  let json: string
  try {
    json = new TextDecoder().decode(base64UrlToBytes(token))
  } catch {
    throw new Error('共有データを読み取れませんでした')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    throw new Error('共有データの形式が不正です')
  }
  return validateStageData(parsed)
}

/** Build a full share URL pointing the game (base) at an encoded stage. */
export function stageShareUrl(data: StageData, base: string): string {
  const sep = base.includes('?') ? '&' : '?'
  return `${base}${sep}${SHARE_PARAM}=${encodeStageData(data)}`
}
