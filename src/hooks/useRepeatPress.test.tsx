import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { RepeatButton } from './useRepeatPress'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('useRepeatPress (RepeatButton)', () => {
  it('fires exactly one step on a plain click', () => {
    const onStep = vi.fn()
    render(<RepeatButton onStep={onStep}>+</RepeatButton>)
    const btn = screen.getByRole('button')
    fireEvent.pointerDown(btn, { button: 0 })
    fireEvent.pointerUp(btn)
    expect(onStep).toHaveBeenCalledTimes(1)
  })

  it('auto-repeats (accelerating) while held, then stops on release', () => {
    vi.useFakeTimers()
    const onStep = vi.fn()
    render(<RepeatButton onStep={onStep}>+</RepeatButton>)
    const btn = screen.getByRole('button')
    fireEvent.pointerDown(btn, { button: 0 }) // immediate step
    expect(onStep).toHaveBeenCalledTimes(1)
    // No repeat before the initial hold delay.
    vi.advanceTimersByTime(300)
    expect(onStep).toHaveBeenCalledTimes(1)
    // After the delay the repeat begins.
    vi.advanceTimersByTime(200)
    const afterFirstRepeat = onStep.mock.calls.length
    expect(afterFirstRepeat).toBeGreaterThan(1)
    // It keeps ticking (and accelerating) while held.
    vi.advanceTimersByTime(500)
    expect(onStep.mock.calls.length).toBeGreaterThan(afterFirstRepeat)
    // Releasing stops further repeats.
    fireEvent.pointerUp(btn)
    const atRelease = onStep.mock.calls.length
    vi.advanceTimersByTime(1000)
    expect(onStep.mock.calls.length).toBe(atRelease)
  })

  it('does not step when disabled', () => {
    vi.useFakeTimers()
    const onStep = vi.fn()
    render(
      <RepeatButton onStep={onStep} disabled>
        +
      </RepeatButton>,
    )
    const btn = screen.getByRole('button')
    fireEvent.pointerDown(btn, { button: 0 })
    vi.advanceTimersByTime(1000)
    expect(onStep).not.toHaveBeenCalled()
  })

  it('steps once on keyboard activation (Enter)', () => {
    const onStep = vi.fn()
    render(<RepeatButton onStep={onStep}>+</RepeatButton>)
    fireEvent.keyDown(screen.getByRole('button'), { key: 'Enter' })
    expect(onStep).toHaveBeenCalledTimes(1)
  })
})
