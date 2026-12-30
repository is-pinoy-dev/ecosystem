import { describe, expect, it } from "vitest"

import { Pacer } from "./pacer"

/** Runs for some seconds; `frame` says how long each one takes to draw. */
function run(
  pacer: Pacer,
  seconds: number,
  frame: (sharpness: number) => number
) {
  for (let t = 0; t < seconds; ) {
    const elapsed = frame(pacer.sharpness)
    pacer.observe(elapsed)
    t += elapsed
  }
  return pacer.sharpness
}

describe("Pacer", () => {
  it("leaves a smooth map at full sharpness", () => {
    expect(run(new Pacer(), 10, () => 1 / 60)).toBe(1)
  })

  it("trades sharpness for smoothness where that works", () => {
    // Drawing time follows the number of pixels.
    const pacer = new Pacer()
    const sharpness = run(pacer, 20, (sharp) => 0.05 * sharp ** 2)
    expect(sharpness).toBeLessThan(1)
    expect(0.05 * sharpness ** 2).toBeLessThan(1 / 40)
  })

  it("goes back to sharp where the frame rate is capped anyway", () => {
    // A phone saving power draws 30 frames a second however little it draws.
    expect(run(new Pacer(), 20, () => 1 / 30)).toBeCloseTo(1)
  })

  it("does not mistake a tab coming back for a slow frame", () => {
    const pacer = new Pacer()
    for (let i = 0; i < 200; i++) pacer.observe(i % 10 === 0 ? 3 : 1 / 60)
    expect(pacer.sharpness).toBe(1)
  })
})
