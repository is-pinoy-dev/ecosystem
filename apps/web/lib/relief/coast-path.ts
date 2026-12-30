/**
 * Traces the coastline as a flat SVG path, which is what the hero shows before
 * the model loads. The result is stored in coast.json so that no request pays
 * for working it out; `vitest run -u` rewrites it after the terrain changes.
 */

import { boundsOf, type Point } from "./geometry"
import { finish } from "./slices"
import { cutLand, type Terrain } from "./terrain"

/** Every island's coastline as a closed loop. */
export function traceCoast(terrain: Terrain): Point[][] {
  const { points, coast } = finish(cutLand(terrain))
  const next = new Map<number, number>()
  for (let i = 0; i < coast.length; i += 2) next.set(coast[i]!, coast[i + 1]!)

  const loops: Point[][] = []
  for (const start of next.keys()) {
    const loop: Point[] = []
    let at: number | undefined = start
    while (at !== undefined && next.has(at)) {
      loop.push(points[at]!)
      const following: number = next.get(at)!
      next.delete(at)
      at = following
    }
    loops.push(loop)
  }
  return loops
}

/** Douglas-Peucker: drops points that sit within `tolerance` of the line. */
function simplify(points: Point[], tolerance: number): Point[] {
  const [first, last] = [points[0]!, points[points.length - 1]!]
  const [lx, ly] = [last[0] - first[0], last[1] - first[1]]
  const length = Math.hypot(lx, ly)
  let furthest = 0
  let split = 0
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = [points[i]![0] - first[0], points[i]![1] - first[1]]
    const away =
      length < 1e-9 ? Math.hypot(px, py) : Math.abs(lx * py - ly * px) / length
    if (away > furthest) {
      furthest = away
      split = i
    }
  }
  if (furthest <= tolerance) return [first, last]
  return [
    ...simplify(points.slice(0, split + 1), tolerance).slice(0, -1),
    ...simplify(points.slice(split), tolerance),
  ]
}

export interface CoastPath {
  /** SVG path data, in hundredths of a scene unit with y pointing down. */
  d: string
  viewBox: string
}

export function coastPath(terrain: Terrain, tolerance = 0.025): CoastPath {
  const loops = traceCoast(terrain)
  const { left, right, bottom, top } = boundsOf(loops.flat())

  // Hundredths are finer than a pixel at any size this is shown. Rounding the
  // running position, not each offset, keeps the error from adding up.
  const cents = (value: number) => Math.round(value * 100)
  const d = loops
    .map((loop) => {
      const kept = simplify([...loop, loop[0]!], tolerance).slice(0, -1)
      if (kept.length < 3) return ""
      let [px, py] = [0, 0]
      const moves = kept.map(([x, y], i) => {
        const [cx, cy] = [cents(x), cents(-y)]
        const move = i === 0 ? `M${cx} ${cy}` : `l${cx - px} ${cy - py}`
        ;[px, py] = [cx, cy]
        return move
      })
      return `${moves.join("")}z`
    })
    .join("")

  return {
    d,
    viewBox: [left, -top, right - left, top - bottom].map(cents).join(" "),
  }
}
