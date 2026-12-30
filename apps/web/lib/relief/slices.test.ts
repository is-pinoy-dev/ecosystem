import { describe, expect, it } from "vitest"

import { finish, finishInSlices, type Sliced } from "./slices"

function* countTo(total: number, onStep?: () => void): Sliced<number> {
  for (let i = 0; i < total; i++) {
    onStep?.()
    yield
  }
  return total
}

describe("finishInSlices", () => {
  it("comes to the same result as doing it in one go", async () => {
    expect(await finishInSlices(countTo(50))).toBe(finish(countTo(50)))
  })

  it("lets the page breathe while the work goes on", async () => {
    // Each step takes 2ms, so a tap would wait 200ms if this never let go.
    const busy = () => {
      const until = performance.now() + 2
      while (performance.now() < until);
    }
    let turns = 0
    const ticking = setInterval(() => turns++, 0)
    await finishInSlices(countTo(100, busy))
    clearInterval(ticking)
    expect(turns).toBeGreaterThan(10)
  })
})
