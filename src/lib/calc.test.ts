import { describe, expect, it } from 'vitest'
import { G } from '@/engine/types'
import { evaluate } from '@/lib/calc'

/** Assert a successful evaluation close to `expected`. */
function val(expr: string, expected: number, precision = 9) {
  const r = evaluate(expr)
  expect(r.ok, `expected ${expr} to evaluate, got ${r.ok ? '' : r.error}`).toBe(true)
  if (r.ok) expect(r.value).toBeCloseTo(expected, precision)
}

/** Assert evaluation fails (returns an error rather than throwing). */
function err(expr: string) {
  const r = evaluate(expr)
  expect(r.ok, `expected ${expr} to fail`).toBe(false)
}

describe('calc evaluate', () => {
  it('arithmetic and precedence', () => {
    val('1+2*3', 7)
    val('(1+2)*3', 9)
    val('10-2-3', 5) // left-associative subtraction
    val('8/2/2', 2) // left-associative division
    val('7%3', 1)
    val('2*-3', -6)
  })

  it('handles the motivating expression', () => {
    val('(3+sqrt(2))/3', (3 + Math.SQRT2) / 3)
  })

  it('unary minus binds looser than power', () => {
    val('-2^2', -4) // -(2^2)
    val('2^-2', 0.25)
    val('-3', -3)
    val('--3', 3)
  })

  it('power is right-associative', () => {
    val('2^3^2', 512) // 2^(3^2)
  })

  it('trig functions use degrees', () => {
    val('sin(30)', 0.5)
    val('cos(60)', 0.5)
    val('tan(45)', 1)
    val('sin(90)', 1)
    val('cos(0)', 1)
  })

  it('inverse trig returns degrees', () => {
    val('asin(0.5)', 30)
    val('acos(0.5)', 60)
    val('atan(1)', 45)
    val('atan2(1,1)', 45)
  })

  it('other functions', () => {
    val('sqrt(2)', Math.SQRT2)
    val('abs(-5)', 5)
    val('pow(2,10)', 1024)
    val('min(3,1,2)', 1)
    val('max(3,1,2)', 3)
    val('hypot(3,4)', 5)
    val('floor(2.7)', 2)
    val('ceil(2.1)', 3)
    val('round(2.5)', 3)
    val('ln(e)', 1)
    val('log(1000)', 3)
  })

  it('constants', () => {
    val('pi', Math.PI)
    val('e', Math.E)
    val('g', G)
    val('2*pi*5', 2 * Math.PI * 5)
  })

  it('whitespace and decimals tolerated', () => {
    val('  3.5 + .5 ', 4)
    val('1.5e2', 150)
    val('1e-2', 0.01)
  })

  it('bare numbers (backward compatible with parseFloat use)', () => {
    val('42', 42)
    val('-3.14', -3.14)
  })

  it('rejects malformed input', () => {
    err('') // empty
    err('   ') // whitespace only
    err('(1+2') // unbalanced
    err('1+2)') // trailing close
    err('1+') // dangling operator
    err('foo(2)') // unknown function
    err('xyz') // unknown constant
    err('sin(1,2)') // wrong arity
    err('2 3') // two values, no operator
    err('1/0') // non-finite result
    err('@') // illegal char
  })
})
