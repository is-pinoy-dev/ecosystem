/**
 * Reduces NOAA's ETOPO1 elevation model to the two small grids behind the hero
 * map (lib/relief/terrain-data.ts). Only needed to change how much detail the
 * map keeps; the generated file is committed. The second line redraws the flat
 * outline the page is served with (lib/relief/coast.json) to match.
 *
 *   node scripts/build-relief.mjs <etopo1.tif>
 *   pnpm exec vitest run -u lib/relief/terrain.test.ts
 *
 * The input is a 1 arc-minute, 16-bit GeoTIFF of the box below, public domain:
 *
 *   https://gis.ngdc.noaa.gov/arcgis/rest/services/DEM_mosaics/ETOPO1_ice_surface/ImageServer/exportImage
 *     ?bbox=116.4,4.2,127.1,21.4&bboxSR=4326&imageSR=4326&size=642,1032
 *     &format=tiff&pixelType=S16&f=image
 */
import { Buffer } from "node:buffer"
import { readFileSync, writeFileSync } from "node:fs"
import process from "node:process"

const WEST = 116.4
const NORTH = 21.4
const CELLS_PER_DEGREE = 60

/** Output grids. Coastlines need the detail; mountains read better without it. */
const COAST = { west: 116.6, north: 21.3, step: 0.05, cols: 207, rows: 339 }
const HEIGHT = { west: 116.6, north: 21.3, step: 0.08, cols: 130, rows: 212 }

/** Heights are stored as a share of this, on a curve that favours low hills. */
const HIGHEST = 2500
const CURVE = 0.7

const OUTPUT = new URL("../lib/relief/terrain-data.ts", import.meta.url)

// --- Read the elevation model -----------------------------------------------

function readElevation(path) {
  const file = readFileSync(path)
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength)
  const little = file.toString("latin1", 0, 2) === "II"
  const u16 = (at) => view.getUint16(at, little)
  const u32 = (at) => view.getUint32(at, little)

  const tags = new Map()
  const directory = u32(4)
  for (let i = 0; i < u16(directory); i++) {
    const at = directory + 2 + i * 12
    const read = u16(at + 2) === 3 ? u16 : u32
    const size = u16(at + 2) === 3 ? 2 : 4
    const count = u32(at + 4)
    const start = count * size <= 4 ? at + 8 : u32(at + 8)
    tags.set(
      u16(at),
      Array.from({ length: Math.min(count, 4096) }, (_, k) =>
        read(start + k * size)
      )
    )
  }

  const [width] = tags.get(256)
  const [height] = tags.get(257)
  const [compression] = tags.get(259)
  const [tileWidth] = tags.get(322)
  const [tileHeight] = tags.get(323)
  if (compression !== 1) throw new Error("Expected an uncompressed GeoTIFF.")

  const tiles = tags.get(324)
  const tilesAcross = Math.ceil(width / tileWidth)
  const metres = new Float32Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const tile =
        Math.floor(y / tileHeight) * tilesAcross + Math.floor(x / tileWidth)
      const inTile = (y % tileHeight) * tileWidth + (x % tileWidth)
      metres[y * width + x] = view.getInt16(tiles[tile] + inTile * 2, little)
    }
  }
  return { width, height, metres }
}

const { width, height, metres } = readElevation(process.argv[2])

// --- Keep the Philippines ---------------------------------------------------

/** Land inside the box that belongs to a neighbour, or that is only a reef. */
function isElsewhere(lon, lat) {
  if (lat > 21.25) return true
  if (lon < 118.5 && lat > 14) return true
  if (lat < 5.72 && lon > 126) return true // Miangas, Talaud
  if (lat < 7.45 && lat >= 6.3 && lon < 117.95) return true // Banggi, Sabah
  if (lat < 6.3 && lat >= 5.6 && lon < 119) return true // Sandakan
  return lat < 5.6 && lon < 119.33 // Dent peninsula, Semporna
}

const isLand = new Uint8Array(width * height)
for (let y = 0; y < height; y++) {
  for (let x = 0; x < width; x++) {
    const lon = WEST + (x + 0.5) / CELLS_PER_DEGREE
    const lat = NORTH - (y + 0.5) / CELLS_PER_DEGREE
    const i = y * width + x
    isLand[i] = metres[i] > 0 && !isElsewhere(lon, lat) ? 1 : 0
  }
}

/** Every island as a list of cells. */
function findIslands() {
  const islands = []
  const seen = new Uint8Array(width * height)
  for (let start = 0; start < isLand.length; start++) {
    if (!isLand[start] || seen[start]) continue
    const cells = [start]
    seen[start] = 1
    for (const cell of cells) {
      const cx = cell % width
      const cy = Math.floor(cell / width)
      for (
        let y = Math.max(0, cy - 1);
        y <= Math.min(height - 1, cy + 1);
        y++
      ) {
        for (
          let x = Math.max(0, cx - 1);
          x <= Math.min(width - 1, cx + 1);
          x++
        ) {
          const next = y * width + x
          if (!isLand[next] || seen[next]) continue
          seen[next] = 1
          cells.push(next)
        }
      }
    }
    islands.push(cells)
  }
  return islands
}

/**
 * Specks go. Small islands are lifted a little, because anything narrower than
 * the output grid would otherwise blur away between two of its nodes.
 */
const presence = new Float32Array(width * height)
for (const cells of findIslands()) {
  if (cells.length < 7) continue
  const lift = cells.length < 20 ? 1.7 : cells.length < 60 ? 1.25 : 1
  for (const cell of cells) presence[cell] = lift
}

// --- Smooth -----------------------------------------------------------------

function blur(source, sigma) {
  const reach = Math.ceil(sigma * 3)
  const kernel = Array.from({ length: reach * 2 + 1 }, (_, i) =>
    Math.exp(-((i - reach) ** 2) / (2 * sigma * sigma))
  )
  const total = kernel.reduce((sum, weight) => sum + weight, 0)
  const clamp = (value, max) => Math.min(max, Math.max(0, value))
  const pass = (input, dx, dy) => {
    const output = new Float32Array(width * height)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let sum = 0
        for (let i = -reach; i <= reach; i++) {
          const sx = clamp(x + i * dx, width - 1)
          const sy = clamp(y + i * dy, height - 1)
          sum += kernel[i + reach] * input[sy * width + sx]
        }
        output[y * width + x] = sum / total
      }
    }
    return output
  }
  return pass(pass(source, 1, 0), 0, 1)
}

/** Leans towards the highest ground nearby, so volcanoes survive smoothing. */
function emphasisePeaks(radius, amount) {
  const peaks = new Float32Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (!presence[i]) continue
      let highest = metres[i]
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (dx * dx + dy * dy > radius * radius + 1) continue
          const near = (y + dy) * width + x + dx
          if (presence[near]) highest = Math.max(highest, metres[near])
        }
      }
      peaks[i] = amount * highest + (1 - amount) * Math.max(0, metres[i])
    }
  }
  return peaks
}

const shoreline = blur(presence, 0.95)
const peaks = emphasisePeaks(2, 0.6)
const landWeight = presence.map((value) => (value ? 1 : 0))

// Dividing by the blurred land keeps the sea from dragging coastal hills down,
// and the wide pass carries heights far enough offshore to interpolate against.
const near = { sum: blur(peaks, 1.6), weight: blur(landWeight, 1.6) }
const wide = { sum: blur(peaks, 7.8), weight: blur(landWeight, 7.8) }
const smoothed = new Float32Array(width * height)
for (let i = 0; i < smoothed.length; i++) {
  if (near.weight[i] > 0.02) smoothed[i] = near.sum[i] / near.weight[i]
  else if (wide.weight[i] > 1e-4) smoothed[i] = wide.sum[i] / wide.weight[i]
}

// --- Sample onto the output grids ------------------------------------------

function sample(field, lon, lat) {
  const x = Math.min(width - 1.001, (lon - WEST) * CELLS_PER_DEGREE - 0.5)
  const y = Math.min(height - 1.001, (NORTH - lat) * CELLS_PER_DEGREE - 0.5)
  const [x0, y0] = [Math.floor(x), Math.floor(y)]
  const [u, v] = [x - x0, y - y0]
  const at = (dx, dy) => field[(y0 + dy) * width + x0 + dx]
  return (
    (at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) +
    (at(0, 1) * (1 - u) + at(1, 1) * u) * v
  )
}

const quantise = (value) => Math.min(63, Math.max(0, Math.round(value)))

function buildGrid({ west, north, step, cols, rows }, encode) {
  return Array.from({ length: cols * rows }, (_, i) =>
    encode(west + (i % cols) * step, north - Math.floor(i / cols) * step)
  )
}

const SHORE = 0.42
const shore = buildGrid(COAST, (lon, lat) => sample(shoreline, lon, lat))

/** Bays whose mouths are too narrow for this grid turn into holes. Close them. */
function closeHoles(largest) {
  const { cols } = COAST
  const seen = new Uint8Array(shore.length)
  for (const start of shore.keys()) {
    if (seen[start] || shore[start] > SHORE) continue
    const water = [start]
    seen[start] = 1
    for (const node of water) {
      const column = node % cols
      for (const next of [
        column > 0 ? node - 1 : -1,
        column < cols - 1 ? node + 1 : -1,
        node - cols,
        node + cols,
      ]) {
        if (shore[next] === undefined || shore[next] > SHORE) continue
        if (seen[next]) continue
        seen[next] = 1
        water.push(next)
      }
    }
    if (water.length > largest) continue
    for (const node of water) shore[node] = SHORE + 0.15
  }
}
closeHoles(400)

/** 0 is open sea, 63 is well inland, and the coastline runs at 31.5. */
const coastNodes = shore.map((value) =>
  quantise(((value - SHORE) / 0.36) * 31.5 + 31.5)
)
/** From sea level at 0 up to 63. Far from land there is nothing to store. */
const heightNodes = buildGrid(HEIGHT, (lon, lat) =>
  sample(wide.weight, lon, lat) < 0.004
    ? 0
    : quantise(63 * (sample(smoothed, lon, lat) / HIGHEST) ** CURVE)
)

// --- Write ------------------------------------------------------------------

const ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

/** One character per node; "." starts a run: its value, then a count. */
function pack(nodes) {
  let packed = ""
  for (let i = 0; i < nodes.length; ) {
    let run = 1
    while (run < 4095 && nodes[i + run] === nodes[i]) run++
    const symbol = ALPHABET[nodes[i]]
    packed +=
      run > 4
        ? `.${symbol}${ALPHABET[run >> 6]}${ALPHABET[run & 63]}`
        : symbol.repeat(run)
    i += run
  }
  return packed
}

const describe = (grid, nodes) =>
  `{
  west: ${grid.west},
  north: ${grid.north},
  step: ${grid.step},
  cols: ${grid.cols},
  rows: ${grid.rows},
  packed:
    "${pack(nodes)}",
}`

const source = `// Generated by scripts/build-relief.mjs from NOAA's ETOPO1 elevation model
// (public domain). Do not edit by hand.

export interface PackedGrid {
  /** Longitude and latitude of the first node; rows run south from there. */
  west: number
  north: number
  /** Degrees between neighbouring nodes. */
  step: number
  cols: number
  rows: number
  /** One base64 character per node; "." starts a run of one value. */
  packed: string
}

/** Land against sea. The coastline runs midway between 31 and 32. */
export const COAST_GRID: PackedGrid = ${describe(COAST, coastNodes)}

/** Height, from 0 at sea level to 63 at ${HIGHEST} m, curved to favour low hills. */
export const HEIGHT_GRID: PackedGrid = ${describe(HEIGHT, heightNodes)}
`

writeFileSync(OUTPUT, source)
process.stdout.write(`Wrote ${Buffer.byteLength(source)} bytes.\n`)
