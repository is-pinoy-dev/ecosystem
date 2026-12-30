/** Shared shapes and the few sums the relief map does with them. */

/**
 * Scene units: x runs east, y runs north, z runs up, and one unit is one degree
 * of latitude. The origin is roughly the middle of the country.
 */
const ORIGIN = { lon: 121.9, lat: 12.7 }
/** Meridians draw together away from the equator. */
export const LON_SCALE = Math.cos((ORIGIN.lat * Math.PI) / 180)

export function toScene(lon: number, lat: number) {
  return { x: (lon - ORIGIN.lon) * LON_SCALE, y: lat - ORIGIN.lat }
}

export type Vec3 = readonly [number, number, number]
export type Point = readonly [number, number]

export interface Box {
  left: number
  right: number
  bottom: number
  top: number
}

export const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value))

export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

export function boundsOf(points: Iterable<Point>): Box {
  const box = {
    left: Infinity,
    right: -Infinity,
    bottom: Infinity,
    top: -Infinity,
  }
  for (const [x, y] of points) {
    box.left = Math.min(box.left, x)
    box.right = Math.max(box.right, x)
    box.bottom = Math.min(box.bottom, y)
    box.top = Math.max(box.top, y)
  }
  return box
}

/** The outermost points, counter-clockwise: a rubber band around them all. */
export function convexHull(points: readonly Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const wrap = (ordered: readonly Point[]) => {
    const kept: Point[] = []
    for (const next of ordered) {
      while (kept.length > 1) {
        const [a, b] = [kept[kept.length - 2]!, kept[kept.length - 1]!]
        const turn =
          (b[0] - a[0]) * (next[1] - a[1]) - (b[1] - a[1]) * (next[0] - a[0])
        if (turn > 0) break
        kept.pop()
      }
      kept.push(next)
    }
    return kept.slice(0, -1)
  }
  return [...wrap(sorted), ...wrap(sorted.reverse())]
}
