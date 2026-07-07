import { G } from '@/engine/types'

/**
 * A tiny, safe math-expression evaluator for the in-game calculator and for the
 * parameter inputs (so a field accepts `(3+sqrt(2))/3`, not just a bare number).
 *
 * Pure TS, no React/engine state, no `eval`/`Function` — it tokenises then parses
 * with a hand-written recursive-descent parser, so an untrusted string can never
 * execute code. Unit-tested in `calc.test.ts`.
 *
 * Trig is in DEGREES (`sin(30) === 0.5`): this is a physics teaching app where
 * angles are read off the protractor in degrees, so radians would surprise the
 * author. Inverse trig returns degrees to match.
 */

export type EvalResult = { ok: true; value: number } | { ok: false; error: string }

/** Parse and evaluate `expr`. Never throws; a bad expression yields `{ok:false}`. */
export function evaluate(expr: string): EvalResult {
  try {
    const tokens = tokenize(expr)
    if (tokens.length === 0) return { ok: false, error: '式が空です' }
    const parser = new Parser(tokens)
    const value = parser.parseExpression()
    parser.expectEnd()
    if (!Number.isFinite(value)) return { ok: false, error: '計算できません' }
    return { ok: true, value }
  } catch (err) {
    return { ok: false, error: err instanceof CalcError ? err.message : '式が正しくありません' }
  }
}

/** Error carrying a human-readable (Japanese) reason; caught by {@link evaluate}. */
class CalcError extends Error {}

const DEG = Math.PI / 180

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
  g: G, // 9.8 — handy for physics math; kept in sync with the engine constant.
}

/** Built-in functions. `arity` is the exact argument count, or `'1+'` (≥1). */
const FUNCTIONS: Record<string, { arity: number | '1+'; fn: (...a: number[]) => number }> = {
  sqrt: { arity: 1, fn: Math.sqrt },
  cbrt: { arity: 1, fn: Math.cbrt },
  abs: { arity: 1, fn: Math.abs },
  exp: { arity: 1, fn: Math.exp },
  ln: { arity: 1, fn: Math.log },
  log: { arity: 1, fn: Math.log10 },
  log2: { arity: 1, fn: Math.log2 },
  sign: { arity: 1, fn: Math.sign },
  round: { arity: 1, fn: Math.round },
  floor: { arity: 1, fn: Math.floor },
  ceil: { arity: 1, fn: Math.ceil },
  // Trig in degrees.
  sin: { arity: 1, fn: (x) => Math.sin(x * DEG) },
  cos: { arity: 1, fn: (x) => Math.cos(x * DEG) },
  tan: { arity: 1, fn: (x) => Math.tan(x * DEG) },
  // Inverse trig returns degrees.
  asin: { arity: 1, fn: (x) => Math.asin(x) / DEG },
  acos: { arity: 1, fn: (x) => Math.acos(x) / DEG },
  atan: { arity: 1, fn: (x) => Math.atan(x) / DEG },
  atan2: { arity: 2, fn: (y, x) => Math.atan2(y, x) / DEG },
  pow: { arity: 2, fn: Math.pow },
  min: { arity: '1+', fn: Math.min },
  max: { arity: '1+', fn: Math.max },
  hypot: { arity: '1+', fn: Math.hypot },
}

type Token =
  | { kind: 'num'; value: number }
  | { kind: 'name'; value: string }
  | { kind: 'op'; value: '+' | '-' | '*' | '/' | '%' | '^' }
  | { kind: 'lparen' }
  | { kind: 'rparen' }
  | { kind: 'comma' }

const NUM = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/
const NAME = /^[a-zA-Z_][a-zA-Z0-9_]*/

function tokenize(src: string): Token[] {
  const tokens: Token[] = []
  let s = src
  while (s.length > 0) {
    const ch = s[0]
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      s = s.slice(1)
      continue
    }
    if (ch === '(') {
      tokens.push({ kind: 'lparen' })
      s = s.slice(1)
    } else if (ch === ')') {
      tokens.push({ kind: 'rparen' })
      s = s.slice(1)
    } else if (ch === ',') {
      tokens.push({ kind: 'comma' })
      s = s.slice(1)
    } else if ('+-*/%^'.includes(ch)) {
      tokens.push({ kind: 'op', value: ch as (Token & { kind: 'op' })['value'] })
      s = s.slice(1)
    } else if (ch >= '0' && ch <= '9') {
      const m = NUM.exec(s)!
      tokens.push({ kind: 'num', value: Number(m[0]) })
      s = s.slice(m[0].length)
    } else if (ch === '.') {
      const m = NUM.exec(s)
      if (!m) throw new CalcError('予期しない文字: .')
      tokens.push({ kind: 'num', value: Number(m[0]) })
      s = s.slice(m[0].length)
    } else {
      const m = NAME.exec(s)
      if (!m) throw new CalcError(`予期しない文字: ${ch}`)
      tokens.push({ kind: 'name', value: m[0] })
      s = s.slice(m[0].length)
    }
  }
  return tokens
}

class Parser {
  private i = 0
  private readonly tokens: Token[]
  constructor(tokens: Token[]) {
    this.tokens = tokens
  }

  private peek(): Token | undefined {
    return this.tokens[this.i]
  }
  private next(): Token {
    const t = this.tokens[this.i]
    if (!t) throw new CalcError('式が途中で終わっています')
    this.i++
    return t
  }
  private isOp(v: string): boolean {
    const t = this.peek()
    return t?.kind === 'op' && t.value === v
  }

  expectEnd(): void {
    if (this.i !== this.tokens.length) throw new CalcError('式が正しくありません')
  }

  // expr := muldiv (('+' | '-') muldiv)*
  parseExpression(): number {
    let value = this.parseMulDiv()
    for (;;) {
      if (this.isOp('+')) {
        this.next()
        value += this.parseMulDiv()
      } else if (this.isOp('-')) {
        this.next()
        value -= this.parseMulDiv()
      } else break
    }
    return value
  }

  // muldiv := unary (('*' | '/' | '%') unary)*
  private parseMulDiv(): number {
    let value = this.parseUnary()
    for (;;) {
      if (this.isOp('*')) {
        this.next()
        value *= this.parseUnary()
      } else if (this.isOp('/')) {
        this.next()
        value /= this.parseUnary()
      } else if (this.isOp('%')) {
        this.next()
        value %= this.parseUnary()
      } else break
    }
    return value
  }

  // unary := ('+' | '-') unary | power     (so -2^2 === -(2^2))
  private parseUnary(): number {
    if (this.isOp('-')) {
      this.next()
      return -this.parseUnary()
    }
    if (this.isOp('+')) {
      this.next()
      return this.parseUnary()
    }
    return this.parsePower()
  }

  // power := atom ('^' unary)?            (right-associative: exponent is unary)
  private parsePower(): number {
    const base = this.parseAtom()
    if (this.isOp('^')) {
      this.next()
      return base ** this.parseUnary()
    }
    return base
  }

  // atom := number | constant | func '(' args ')' | '(' expr ')'
  private parseAtom(): number {
    const t = this.next()
    if (t.kind === 'num') return t.value
    if (t.kind === 'lparen') {
      const value = this.parseExpression()
      this.expectClose()
      return value
    }
    if (t.kind === 'name') {
      if (this.peek()?.kind === 'lparen') return this.parseCall(t.value)
      const c = CONSTANTS[t.value]
      if (c === undefined) throw new CalcError(`未定義の値: ${t.value}`)
      return c
    }
    throw new CalcError('式が正しくありません')
  }

  private parseCall(name: string): number {
    const def = FUNCTIONS[name]
    if (!def) throw new CalcError(`未定義の関数: ${name}`)
    this.next() // consume '('
    const args: number[] = []
    if (this.peek()?.kind !== 'rparen') {
      args.push(this.parseExpression())
      while (this.peek()?.kind === 'comma') {
        this.next()
        args.push(this.parseExpression())
      }
    }
    this.expectClose()
    if (def.arity === '1+') {
      if (args.length < 1) throw new CalcError(`${name} は引数が必要です`)
    } else if (args.length !== def.arity) {
      throw new CalcError(`${name} は引数${def.arity}個です`)
    }
    return def.fn(...args)
  }

  private expectClose(): void {
    const t = this.peek()
    if (t?.kind !== 'rparen') throw new CalcError('括弧が閉じていません')
    this.i++
  }
}
