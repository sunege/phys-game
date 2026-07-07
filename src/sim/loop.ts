import { FIXED_DT } from '@/engine'

/**
 * Fixed-timestep loop driver (requirement §13: 1/60 s steps). Decouples
 * simulation rate from display refresh by accumulating real elapsed time and
 * running whole physics steps. `onStep` runs zero or more times per frame;
 * `onRender` runs once per frame after stepping.
 */
export interface Loop {
  start(): void
  stop(): void
  readonly running: boolean
}

const MAX_STEPS_PER_FRAME = 5 // avoid a spiral of death after a tab stall

/**
 * @param onStep   advance one fixed physics step
 * @param onRender paint once per frame after stepping
 * @param getSpeed playback rate multiplier read each frame (1 = realtime,
 *   0.25 = slow-mo, 2 = fast). Scales *simulated* time only — every step is
 *   still exactly FIXED_DT, so the physics sequence (and determinism) is
 *   unchanged; the rate just changes how many steps a wall-clock frame consumes.
 */
export function createLoop(
  onStep: () => void,
  onRender: () => void,
  getSpeed: () => number = () => 1,
): Loop {
  let raf = 0
  let last = 0
  let acc = 0
  let running = false

  const frame = (now: number) => {
    if (!running) return
    const elapsed = (now - last) / 1000
    last = now
    acc += elapsed * Math.max(0, getSpeed())

    let steps = 0
    while (acc >= FIXED_DT && steps < MAX_STEPS_PER_FRAME) {
      onStep()
      acc -= FIXED_DT
      steps++
    }
    if (steps === MAX_STEPS_PER_FRAME) acc = 0 // drop backlog

    onRender()
    raf = requestAnimationFrame(frame)
  }

  return {
    start() {
      if (running) return
      running = true
      last = performance.now()
      acc = 0
      raf = requestAnimationFrame(frame)
    },
    stop() {
      running = false
      cancelAnimationFrame(raf)
    },
    get running() {
      return running
    },
  }
}
