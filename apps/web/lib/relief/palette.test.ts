import { describe, expect, it } from "vitest"

import { parseHex } from "./palette"

describe("parseHex", () => {
  it("reads a colour token as the stylesheet hands it over", () => {
    expect(parseHex(" #f5c800")).toEqual([245 / 255, 200 / 255, 0])
  })

  it("reads the short form a minifier leaves behind", () => {
    expect(parseHex("#fff")).toEqual([1, 1, 1])
    expect(parseHex("#0b3")).toEqual(parseHex("#00bb33"))
  })
})
