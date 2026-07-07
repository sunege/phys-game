import { describe, it } from 'vitest'
import { makeBall, step, DEFAULT_PARAMS } from '@/engine/world'
import { kineticEnergy, potentialEnergy } from '@/engine/forces'
import { vec } from '@/engine/vec'
import type { World, Rope } from '@/engine/types'

describe('rope energy diag', () => {
  it('logs energy', () => {
    const ball = makeBall('m', vec(3, 5), {})
    const rope: Rope = { id: 'r', type: 'rope', a: { anchor: vec(0, 5) }, b: { body: 'm' }, length: 3 }
    const world: World = { params: { ...DEFAULT_PARAMS, gravityEnabled: true }, balls: [ball], ropes: [rope], statics: [], reachedGoal: false, time: 0 }
    const E = () => kineticEnergy(ball) + potentialEnergy(ball, world.params)
    console.log('e0', E().toFixed(3))
    for (let i = 1; i <= 240; i++) {
      step(world)
      if (i % 20 === 0) {
        const len = Math.hypot(ball.position.x, ball.position.y - 5)
        console.log(`step ${i}: E=${E().toFixed(3)} len=${len.toFixed(4)} pos=(${ball.position.x.toFixed(2)},${ball.position.y.toFixed(2)}) |v|=${Math.hypot(ball.velocity.x, ball.velocity.y).toFixed(3)}`)
      }
    }
  })
})
