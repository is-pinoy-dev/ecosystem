import { describe, expect, it } from "vitest"

import { NETWORK_LOCATIONS } from "../community-profiles"
import { boundsOf, convexHull, toScene, type Point } from "./geometry"
import { finish } from "./slices"
import { coastPath, traceCoast } from "./coast-path"
import {
  buildLandMesh,
  heightAt,
  loadTerrain,
  PART,
  unpackGrid,
} from "./terrain"

// The elevation data is packed into two strings nobody can read, so these check
// it against the country itself: a slip in packing, unpacking or tracing shows
// up as a mountain in the sea or a city under it.

const terrain = finish(loadTerrain())
const loops = traceCoast(terrain)

function shoreAt(lon: number, lat: number) {
  const { x, y } = toScene(lon, lat)
  const { cols, west, north, dx, dy, shore } = terrain
  const row = Math.round((north - y) / dy)
  return shore[row * cols + Math.round((x - west) / dx)]!
}

function heightOf(lon: number, lat: number) {
  const { x, y } = toScene(lon, lat)
  return heightAt(terrain, x, y)
}

const areaOf = (loop: readonly Point[]) =>
  loop.reduce((sum, [x, y], i) => {
    const [nextX, nextY] = loop[(i + 1) % loop.length]!
    return sum + (x * nextY - nextX * y) / 2
  }, 0)

describe("unpackGrid", () => {
  it("reads single values and runs", () => {
    // "." starts a run: its value, then how long it is in two base-64 digits.
    const grid = { west: 0, north: 0, step: 1, cols: 4, rows: 2 }
    expect([...unpackGrid({ ...grid, packed: "AB.CAE__" })]).toEqual([
      0, 1, 2, 2, 2, 2, 63, 63,
    ])
  })
})

describe("terrain", () => {
  it("puts cities on land and the seas around them under water", () => {
    for (const [lon, lat] of [
      [121.05, 14.6], // Manila
      [123.88, 10.35], // Cebu
      [125.55, 7.1], // Davao
      [118.75, 9.8], // Puerto Princesa
    ] as const) {
      expect(shoreAt(lon, lat)).toBeGreaterThan(0)
    }
    for (const [lon, lat] of [
      [120, 8.5], // Sulu Sea
      [118, 15], // South China Sea
      [126.5, 14], // Philippine Sea
    ] as const) {
      expect(shoreAt(lon, lat)).toBeLessThan(0)
    }
  })

  it("raises the Cordillera and Mount Apo well above Manila", () => {
    const manila = heightOf(121.05, 14.6)
    expect(heightOf(120.9, 16.6)).toBeGreaterThan(manila + 0.4)
    expect(heightOf(125.27, 7)).toBeGreaterThan(manila + 0.3)
    expect(Math.max(...terrain.height)).toBeLessThanOrEqual(1)
  })

  it("has ground under every place the map stops at", () => {
    for (const { label, lon, lat } of NETWORK_LOCATIONS) {
      expect(shoreAt(lon, lat), label).toBeGreaterThan(0)
    }
  })
})

describe("traceCoast", () => {
  it("closes every island's outline", () => {
    const oneCell = Math.hypot(terrain.dx, terrain.dy) + 1e-6
    expect(loops.length).toBeGreaterThan(50)
    for (const loop of loops) {
      const [first, last] = [loop[0]!, loop.at(-1)!]
      expect(
        Math.hypot(first[0] - last[0], first[1] - last[1])
      ).toBeLessThanOrEqual(oneCell)
    }
  })
})

describe("buildLandMesh", () => {
  const { vertices, indices, coast } = finish(buildLandMesh(terrain))
  const vertex = (i: number) => [...vertices.subarray(i * 3, i * 3 + 3)]

  it("only refers to vertices it has", () => {
    expect(indices.length % 3).toBe(0)
    expect(indices.reduce((a, b) => Math.max(a, b))).toBeLessThan(
      vertices.length / 3
    )
    expect(vertices.every(Number.isFinite)).toBe(true)
  })

  it("hands over the whole coast", () => {
    expect(boundsOf(coast)).toEqual(boundsOf(loops.flat()))
  })

  it("covers exactly what the coast encloses", () => {
    let surface = 0
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => vertex(indices[i + k]!))
      if (a![2] !== PART.surface) continue
      surface += Math.abs(areaOf([a!, b!, c!].map(([x, y]): Point => [x!, y!])))
    }
    const enclosed = Math.abs(loops.reduce((sum, l) => sum + areaOf(l), 0))
    expect(surface).toBeCloseTo(enclosed, 2)
  })
})

describe("coastPath", () => {
  it("draws the same country the model shows, to the edges", () => {
    const { d, viewBox } = coastPath(terrain)
    const [left, top, width, height] = viewBox.split(" ").map(Number)
    const drawn: Point[] = []
    let [x, y] = [0, 0]
    for (const [, kind, dx, dy] of d.matchAll(/([Ml])(-?\d+) (-?\d+)/g)) {
      const start = kind === "M" ? [0, 0] : [x, y]
      ;[x, y] = [start[0]! + Number(dx), start[1]! + Number(dy)]
      drawn.push([x, y])
    }
    const box = boundsOf(drawn)
    // Simplifying may shave a point off an extreme, but by less than a pixel.
    expect(box.left).toBeCloseTo(left!, -1)
    expect(box.bottom).toBeCloseTo(top!, -1)
    expect(box.right).toBeCloseTo(left! + width!, -1)
    expect(box.top).toBeCloseTo(top! + height!, -1)
  })

  it("matches the copy the page is served with, and stays small", async () => {
    const path = coastPath(terrain)
    expect(path.d.length).toBeLessThan(8000)
    // After a change to the terrain, `vitest run -u` brings the copy up to date.
    await expect(`${JSON.stringify(path, null, 2)}\n`).toMatchFileSnapshot(
      "./coast.json"
    )
  })
})

describe("convexHull", () => {
  it("leaves no point of the coast outside", () => {
    const coast = loops.flat()
    const hull = convexHull(coast)
    for (const [i, a] of hull.entries()) {
      const b = hull[(i + 1) % hull.length]!
      const outside = coast.filter(
        ([x, y]) =>
          (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) < -1e-9
      )
      expect(outside).toEqual([])
    }
  })
})
