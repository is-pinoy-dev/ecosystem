import { describe, expect, it } from "vitest"

import { chooseSide } from "./flag"

const FLAG = 160
const PAGE = 375

describe("chooseSide", () => {
  it("keeps the side it prefers while the flag fits there", () => {
    expect(chooseSide("left", FLAG, { left: 200, right: 204 }, PAGE)).toBe(
      "left"
    )
    expect(chooseSide("right", FLAG, { left: 150, right: 154 }, PAGE)).toBe(
      "right"
    )
  })

  it("crosses over rather than run off the page", () => {
    expect(chooseSide("left", FLAG, { left: 150, right: 154 }, PAGE)).toBe(
      "right"
    )
    expect(chooseSide("right", FLAG, { left: 250, right: 254 }, PAGE)).toBe(
      "left"
    )
  })

  it("stays put when the other side would be worse still", () => {
    expect(chooseSide("right", 300, { left: 100, right: 104 }, PAGE)).toBe(
      "right"
    )
  })
})
