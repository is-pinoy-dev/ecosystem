import { describe, expect, it } from "vitest"

import {
  distanceForScale,
  fitToBox,
  Glide,
  project,
  viewProjection,
  type Pose,
} from "./camera"
import { boundsOf, type Vec3 } from "./geometry"

const ISLAND: Vec3[] = [
  [-4, -7, 0],
  [5, -6, 0],
  [3, 8, 0],
  [-2, 6, 0],
]

const START: Pose = {
  x: 0,
  y: 0,
  yaw: 0.06,
  pitch: 0.95,
  distance: 48,
  shiftX: 0,
  shiftY: 0,
}

describe("viewProjection", () => {
  it("matches the flat drawing when it looks straight down", () => {
    // The model takes over from an SVG of the same outline. They only line up
    // if one scene unit spans the same number of pixels in both.
    const [width, height, pixelsPerUnit] = [500, 800, 38]
    const pose: Pose = {
      ...START,
      yaw: 0,
      pitch: Math.PI / 2,
      distance: distanceForScale(pixelsPerUnit, height),
    }
    const [x, y] = project(viewProjection(pose, width / height), [2, 3, 0])
    expect((x * width) / 2).toBeCloseTo(2 * pixelsPerUnit, 3)
    expect((y * height) / 2).toBeCloseTo(3 * pixelsPerUnit, 3)
  })
})

describe("fitToBox", () => {
  it("fills the box without spilling over, whatever the canvas", () => {
    const box = { left: -0.5, right: 0.8, bottom: -0.9, top: 0.7 }
    for (const aspect of [0.5, 1, 2.2]) {
      const matrix = viewProjection(
        fitToBox(START, aspect, ISLAND, box),
        aspect
      )
      const seen = boundsOf(ISLAND.map((point) => project(matrix, point)))
      const across = (seen.right - seen.left) / (box.right - box.left)
      const along = (seen.top - seen.bottom) / (box.top - box.bottom)
      expect(Math.max(across, along)).toBeCloseTo(1, 2)
      expect(seen.left + seen.right).toBeCloseTo(box.left + box.right, 5)
      expect(seen.bottom + seen.top).toBeCloseTo(box.bottom + box.top, 5)
    }
  })
})

describe("Glide", () => {
  const run = (framesPerSecond: number, seconds: number) => {
    const glide = new Glide(0, 1)
    glide.target = 1
    return Array.from({ length: framesPerSecond * seconds }, () =>
      glide.step(1 / framesPerSecond)
    )
  }

  it("arrives without ever overshooting or turning back", () => {
    const path = run(60, 5)
    expect(path.at(-1)).toBeCloseTo(1, 3)
    for (const [i, value] of path.entries()) {
      expect(value).toBeLessThanOrEqual(1)
      expect(value).toBeGreaterThanOrEqual(path[i - 1] ?? 0)
    }
  })

  it("moves the same on a slow screen as on a fast one", () => {
    const [slow, fast] = [run(30, 1), run(120, 1)]
    for (const [i, value] of slow.entries()) {
      expect(Math.abs(value - fast[i * 4 + 3]!)).toBeLessThan(0.03)
    }
  })

  it("sets off gently, even when redirected halfway", () => {
    const glide = new Glide(0, 1)
    glide.target = 1
    let [before, last] = [0, 0]
    for (let i = 0; i < 180; i++) {
      if (i === 30) glide.target = -1
      const value = glide.step(1 / 60)
      // No frame's speed may differ much from the one before: that is a jolt.
      expect(Math.abs(value - last - (last - before))).toBeLessThan(0.004)
      ;[before, last] = [last, value]
    }
  })
})
