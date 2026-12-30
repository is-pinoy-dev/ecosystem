import { LON_SCALE, toScene, type Point } from "./geometry"
import type { Sliced } from "./slices"
import { COAST_GRID, HEIGHT_GRID, type PackedGrid } from "./terrain-data"

/**
 * The shape of the Philippines.
 *
 * `loadTerrain` unpacks the elevation data and `buildLandMesh` turns it into the
 * surface the WebGL scene draws. Both can be paused after every row, because
 * done in one go they would hold up a slow phone for a noticeable moment.
 */

export interface Terrain {
  cols: number
  rows: number
  /** Scene position of the first node. Columns run east, rows run south. */
  west: number
  north: number
  dx: number
  dy: number
  /** Distance to the nearest coastline, negative at sea. */
  shore: Float32Array
  /** From 0 at sea level to 1 at the highest peaks. */
  height: Float32Array
}

// --- Unpacking ----------------------------------------------------------------

const ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
const DIGITS = new Uint8Array(128)
for (let i = 0; i < ALPHABET.length; i++) DIGITS[ALPHABET.charCodeAt(i)] = i

/** Halfway between the two values that sit either side of the coast. */
const COASTLINE = 31.5

export function unpackGrid({ cols, rows, packed }: PackedGrid): Float32Array {
  const nodes = new Float32Array(cols * rows)
  const digit = (at: number) => DIGITS[packed.charCodeAt(at)]!
  let node = 0
  for (let at = 0; at < packed.length; at++) {
    if (packed.charAt(at) === ".") {
      const run = digit(at + 2) * 64 + digit(at + 3)
      nodes.fill(digit(at + 1), node, node + run)
      node += run
      at += 3
    } else {
      nodes[node++] = digit(at)
    }
  }
  return nodes
}

/** The four weights of a cubic B-spline, which is what lets the lines flow. */
const smoothing = (t: number) => [
  (1 - t) ** 3 / 6,
  (3 * t ** 3 - 6 * t ** 2 + 4) / 6,
  (-3 * t ** 3 + 3 * t ** 2 + 3 * t + 1) / 6,
  t ** 3 / 6,
]

interface Axis {
  /** Where the first sample falls on the source axis, and the gap between. */
  start: number
  step: number
  count: number
}

/** Resamples a grid along its rows and hands it back transposed. */
function* resampleRows(
  source: Float32Array,
  cols: number,
  { start, step, count }: Axis
): Sliced<Float32Array> {
  const rows = source.length / cols
  const output = new Float32Array(count * rows)
  for (let i = 0; i < count; i++) {
    const at = start + i * step
    const base = Math.floor(at)
    const weights = smoothing(at - base)
    for (const [k, weight] of weights.entries()) {
      const column = Math.min(cols - 1, Math.max(0, base + k - 1))
      for (let row = 0; row < rows; row++) {
        output[i * rows + row]! += weight * source[row * cols + column]!
      }
    }
    yield
  }
  return output
}

/** Reads one stored grid at the nodes of another. */
function* resample(from: PackedGrid, to: PackedGrid): Sliced<Float32Array> {
  const step = to.step / from.step
  const across = yield* resampleRows(unpackGrid(from), from.cols, {
    start: (to.west - from.west) / from.step,
    step,
    count: to.cols,
  })
  return yield* resampleRows(across, from.rows, {
    start: (from.north - to.north) / from.step,
    step,
    count: to.rows,
  })
}

/**
 * Turns a land/sea field into signed distance from the coastline. Nodes beside
 * the coast get their exact distance to it; the rest are filled by sweeping
 * outward from those in each diagonal direction.
 */
function* distanceToCoast(
  field: Float32Array,
  cols: number,
  rows: number,
  step: number
): Sliced<Float32Array> {
  const distance = new Float32Array(field.length).fill(Infinity)
  const crossing = (a: number, b: number) =>
    a > 0 === b > 0 ? Infinity : (Math.abs(a) / Math.abs(a - b)) * step

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c
      const here = field[i]!
      const across = Math.min(
        c > 0 ? crossing(here, field[i - 1]!) : Infinity,
        c < cols - 1 ? crossing(here, field[i + 1]!) : Infinity
      )
      const down = Math.min(
        r > 0 ? crossing(here, field[i - cols]!) : Infinity,
        r < rows - 1 ? crossing(here, field[i + cols]!) : Infinity
      )
      distance[i] =
        across < Infinity && down < Infinity
          ? (across * down) / Math.max(1e-9, Math.hypot(across, down))
          : Math.min(across, down)
    }
    yield
  }

  const isKnown = Uint8Array.from(distance, (value) =>
    value < Infinity ? 1 : 0
  )
  yield
  for (let sweep = 0; sweep < 4; sweep++) {
    const south = sweep < 2
    const east = sweep % 2 === 0
    for (let n = 0; n < rows; n++) {
      const r = south ? n : rows - 1 - n
      for (let m = 0; m < cols; m++) {
        const c = east ? m : cols - 1 - m
        const i = r * cols + c
        if (isKnown[i]) continue
        const a = Math.min(
          c > 0 ? distance[i - 1]! : Infinity,
          c < cols - 1 ? distance[i + 1]! : Infinity
        )
        const b = Math.min(
          r > 0 ? distance[i - cols]! : Infinity,
          r < rows - 1 ? distance[i + cols]! : Infinity
        )
        if (a === Infinity && b === Infinity) continue
        const reached =
          Math.abs(a - b) >= step
            ? Math.min(a, b) + step
            : (a + b + Math.sqrt(2 * step * step - (a - b) ** 2)) / 2
        if (reached < distance[i]!) distance[i] = reached
      }
      yield
    }
  }

  return distance.map((value, i) => (field[i]! > 0 ? value : -value))
}

export function* loadTerrain(): Sliced<Terrain> {
  const { west, north, step, cols, rows } = COAST_GRID
  const height = yield* resample(HEIGHT_GRID, COAST_GRID)
  const shore = yield* distanceToCoast(
    unpackGrid(COAST_GRID).map((value) => value - COASTLINE),
    cols,
    rows,
    step
  )
  yield

  const origin = toScene(west, north)
  return {
    cols,
    rows,
    west: origin.x,
    north: origin.y,
    dx: step * LON_SCALE,
    dy: step,
    shore,
    height: height.map((value) => value / 63),
  }
}

/** How high the land stands at a scene position. */
export function heightAt(terrain: Terrain, x: number, y: number): number {
  const { cols, west, north, dx, dy, height } = terrain
  const row = Math.round((north - y) / dy)
  return height[row * cols + Math.round((x - west) / dx)]!
}

// --- The surface --------------------------------------------------------------

interface Land {
  points: Point[]
  /** Triangles covering the land, as point indices. */
  faces: number[]
  /** Segments along the coast, as pairs of point indices. */
  coast: number[]
}

/** Marching squares, keeping both the filled area and its boundary. */
export function* cutLand({
  cols,
  rows,
  west,
  north,
  dx,
  dy,
  shore,
}: Terrain): Sliced<Land> {
  const land: Land = { points: [], faces: [], coast: [] }
  const nodeIds = new Int32Array(shore.length).fill(-1)
  const eastIds = new Int32Array(shore.length).fill(-1)
  const southIds = new Int32Array(shore.length).fill(-1)

  /** Finds the point made earlier for this slot, or makes it. */
  const pointAt = (ids: Int32Array, i: number, east: number, south: number) => {
    if (ids[i]! < 0) {
      const column = i % cols
      const row = (i - column) / cols
      ids[i] = land.points.length
      land.points.push([
        west + (column + east) * dx,
        north - (row + south) * dy,
      ])
    }
    return ids[i]!
  }

  const coastPoint = (i: number, j: number) => {
    const first = Math.min(i, j)
    const second = Math.max(i, j)
    const t = shore[first]! / (shore[first]! - shore[second]!)
    return second - first === 1
      ? pointAt(eastIds, first, t, 0)
      : pointAt(southIds, first, 0, t)
  }

  const outline: number[] = []
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const i = r * cols + c
      const corners = [i, i + 1, i + cols + 1, i + cols]
      const isLand = corners.map((corner) => shore[corner]! > 0)
      if (!isLand.includes(true)) continue

      // Walk the cell's corners; wherever the walk leaves the land and comes
      // back, the two crossings join up into a piece of the coast.
      outline.length = 0
      let left = -1
      let firstReturn = -1
      for (let k = 0; k < 4; k++) {
        const next = (k + 1) % 4
        if (isLand[k]) outline.push(pointAt(nodeIds, corners[k]!, 0, 0))
        if (isLand[k] === isLand[next]) continue
        const point = coastPoint(corners[k]!, corners[next]!)
        outline.push(point)
        if (isLand[k]) left = point
        else if (left >= 0) {
          land.coast.push(left, point)
          left = -1
        } else firstReturn = point
      }
      if (left >= 0) land.coast.push(left, firstReturn)

      for (let k = 2; k < outline.length; k++) {
        land.faces.push(outline[0]!, outline[k - 1]!, outline[k]!)
      }
    }
    yield
  }
  return land
}

/** Which part of the model a vertex belongs to. */
export const PART = { surface: 0, cliffTop: 1, cliffFoot: 2 } as const

export interface LandMesh {
  /** x, y and a `PART`, for each vertex. */
  vertices: Float32Array<ArrayBuffer>
  indices: Uint32Array<ArrayBuffer>
  /** Every point along the coast, in no particular order. */
  coast: Point[]
}

/** The land's surface, on a low cliff that follows the coast. */
export function* buildLandMesh(terrain: Terrain): Sliced<LandMesh> {
  const { points, faces, coast } = yield* cutLand(terrain)
  const vertices = new Float32Array((points.length + coast.length * 2) * 3)
  const indices = new Uint32Array(faces.length + coast.length * 3)

  let count = 0
  const addVertex = ([x, y]: Point, part: number) => {
    vertices[count * 3] = x
    vertices[count * 3 + 1] = y
    vertices[count * 3 + 2] = part
    return count++
  }
  for (const [i, point] of points.entries()) {
    addVertex(point, PART.surface)
    if (i % 500 === 0) yield
  }
  indices.set(faces)
  yield

  for (let i = 0; i < coast.length; i += 2) {
    const from = points[coast[i]!]!
    const to = points[coast[i + 1]!]!
    const a = addVertex(from, PART.cliffTop)
    const b = addVertex(to, PART.cliffTop)
    const c = addVertex(to, PART.cliffFoot)
    const d = addVertex(from, PART.cliffFoot)
    indices.set([a, b, c, a, c, d], faces.length + i * 3)
    if (i % 500 === 0) yield
  }
  return { vertices, indices, coast: coast.map((i) => points[i]!) }
}
