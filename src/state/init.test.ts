import { beforeEach, describe, expect, it } from 'vitest'
import { useGame } from './store'
import { useProgress } from './progress'

/** Editable initial conditions (position from stage 1, velocity from stage 2). */
describe('initial conditions', () => {
  beforeEach(() => {
    // Unlock every lever. Initial position is gated per-stage by its placement
    // range (Stage 1 has one); initial velocity is bounded by the player's
    // velocity cap (base ±8), so it's editable on any stage that doesn't lock it.
    useProgress.setState({
      clearedStages: [],
      observationLevel: 2,
      editables: ['gravity', 'friction', 'initialPosition', 'initialVelocity'],
      caps: { gravityMax: 2, frictionMax: 1, velocityMax: 8, massMax: 5, springKMax: 20 },
    })
    useGame.getState().loadStage(1)
  })

  it('defaults are taken from the stage build', () => {
    const { initialPosition, world } = useGame.getState()
    expect(initialPosition).toEqual(world.balls[0].position)
  })

  it('setInitialPosition clamps to the stage range and applies to the world', () => {
    useGame.getState().setInitialPosition({ x: 999, y: -999 })
    const { initialPosition, world } = useGame.getState()
    // stage 1 range is x∈[-5,5], y∈[5,8].
    expect(initialPosition).toEqual({ x: 5, y: 5 })
    expect(world.balls[0].position).toEqual({ x: 5, y: 5 })
  })

  it('applies velocity edits on any unlocked stage, clamped to the velocity cap (stage 1)', () => {
    useGame.getState().setInitialVelocity({ x: 99, y: -99 })
    // base velocity cap is ±8 m/s per axis
    expect(useGame.getState().initialVelocity).toEqual({ x: 8, y: -8 })
    expect(useGame.getState().world.balls[0].velocity).toEqual({ x: 8, y: -8 })
  })

  it('applies velocity edits on a stage that requires the lever, even when unowned (requiredFree)', () => {
    // S2's intended solution requires initialVelocity, so it is editable for free
    // there whether or not the player has bought the lever — the main goal stays
    // solvable independent of the shop.
    useProgress.setState({ editables: ['gravity', 'initialPosition'] })
    useGame.getState().loadStage(2)
    useGame.getState().setInitialVelocity({ x: 5, y: 0 })
    expect(useGame.getState().initialVelocity).toEqual({ x: 5, y: 0 })
    expect(useGame.getState().world.balls[0].velocity).toEqual({ x: 5, y: 0 })
  })

  it('applies velocity edits once unlocked (stage 2)', () => {
    useGame.getState().loadStage(2)
    useGame.getState().setInitialVelocity({ x: 3, y: -2 })
    const { initialVelocity, world } = useGame.getState()
    expect(initialVelocity).toEqual({ x: 3, y: -2 })
    expect(world.balls[0].velocity).toEqual({ x: 3, y: -2 })
  })

  it('only edits while idle (no-op once running)', () => {
    const before = useGame.getState().initialPosition
    useGame.getState().run()
    useGame.getState().setInitialPosition({ x: 1, y: 5 })
    expect(useGame.getState().initialPosition).toEqual(before)
    useGame.getState().reset()
  })

  it('reset rebuilds the world at the edited initial conditions', () => {
    useGame.getState().loadStage(2)
    // Stage 2's placement range is x∈[-1,1], y∈[1.5,6].
    useGame.getState().setInitialPosition({ x: -1, y: 3 })
    useGame.getState().setInitialVelocity({ x: 1.5, y: 0 })
    useGame.getState().run()
    useGame.getState().reset()
    const ball = useGame.getState().world.balls[0]
    expect(ball.position).toEqual({ x: -1, y: 3 })
    expect(ball.velocity).toEqual({ x: 1.5, y: 0 })
  })
})
