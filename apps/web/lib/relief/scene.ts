import {
  distanceForScale,
  fitToBox,
  Glide,
  POSE_KEYS,
  project,
  scaleAtDistance,
  sunProjection,
  viewProjection,
  type Pose,
} from "./camera"
import { boundsOf, clamp, convexHull, type Box, type Vec3 } from "./geometry"
import {
  compilePrograms,
  createFramebuffer,
  createMesh,
  createTexture,
  TEXTURE_UNITS,
  type Gl,
  type Mesh,
  type Program,
  type Uniforms,
} from "./gl"
import { Pacer } from "./pacer"
import {
  depthFragment,
  landFragment,
  landVertex,
  seaFragment,
  seaVertex,
  skylightFragment,
  skylightVertex,
  stakeFragment,
  stakeVertex,
} from "./shaders"
import { finishInSlices, pause } from "./slices"
import {
  buildLandMesh,
  heightAt,
  loadTerrain,
  type LandMesh,
  type Terrain,
} from "./terrain"

export type Rgb = readonly [number, number, number]

export interface ReliefPalette {
  /** Every line. Dark ink thickens in the shade; pale ink, in the light. */
  ink: Rgb
  /** The land between the lines. */
  ground: Rgb
  /** Markers, and the land around the active one. */
  signal: Rgb
}

export interface ReliefPlace {
  /** Scene position; see `toScene`. */
  x: number
  y: number
  /** How far the camera leans when it visits, in radians. */
  yaw: number
  pitch: number
}

/** The top of the active marker, in CSS pixels on the canvas. */
export interface Tip {
  left: number
  right: number
  y: number
  /** How far the marker shifts to the right with every pixel down from there. */
  lean: number
}

export interface ReliefOptions {
  places: readonly ReliefPlace[]
  palette: ReliefPalette
  /** Settle at once and never drift, for people who ask for less motion. */
  still: boolean
  onTip: (tip: Tip) => void
  /** The active marker is up, or a resize moved it; its top will rest here. */
  onArrive: (rest: Tip) => void
}

/** Where the map sits on the canvas, which reaches past it on every side. */
export interface ReliefFrame {
  x: number
  y: number
  width: number
  height: number
  /** How tall the active marker stands, in CSS pixels. */
  mast: number
}

/** The land, in scene units. */
const RELIEF = {
  /** How far the coast stands above the sea, and the highest peak above that. */
  base: 0.04,
  peak: 0.9,
  /** How far a passing ripple lifts level ground. */
  swell: 0.14,
  /** How much the land around the active place grows, and how far out. */
  lift: 0.4,
  reach: 0.95,
  /** From one line to the next. */
  spacing: 0.12,
}

/** Line weights for each kind of ink. The shaders say what each number does. */
const PENS = {
  dark: { land: [0.28, 0.85, 0.4, 1], sea: [0.9, 0.4, 1.2, 0] },
  pale: { land: [0.2, 0.75, 0.36, 0.55], sea: [0.7, 0.3, 1.4, 1] },
}

const SUN = { azimuth: 2.75, altitude: 0.62 }

/** Where the camera rests, and how much closer it then stands. */
const CAMERA = { yaw: 0.06, pitch: 0.95, zoom: 0.96 }
/** How far it moves from the middle of the map towards the active place. */
const PULL = { x: 0.38, y: 0.18 }

const SHADOW_SIZE = 2048
/** How far the sea is drawn past the terrain grid, and how finely it is lit. */
const SEA_MARGIN = 2.6
const SKYLIGHT_DETAIL = 60

const STAKE = { half: 0.04, idle: 0.1 }
/** Higher than anything that casts a shadow, at the top of its swell. */
const CEILING = 2.2
/** A marker's whole shadow would run far out to sea, so only its foot casts. */
const STAKE_SHADOW = 0.3

/** As far out as the coast may go, which leaves room for it to sway. */
const CANVAS_EDGE = 0.93

/** Seconds, from the first frame or from the start of a visit. */
const OPENING = { hold: 0.25, spread: 0.07, firstArrival: 1.7 }
const TRAVEL = 0.75

/** Two triangles covering 0 to 1 on both axes. */
const QUAD = new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1])

/** A square post without a base: corner x, y, z then normal x, y, z. */
function buildStake() {
  const vertices: number[] = []
  const addFace = (corners: Vec3[], normal: Vec3) => {
    for (const i of [0, 1, 2, 0, 2, 3]) vertices.push(...corners[i]!, ...normal)
  }
  for (const [nx, ny] of [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ] as const) {
    const [ax, ay, bx, by] = [nx - ny, ny + nx, nx + ny, ny - nx]
    addFace(
      [
        [ax, ay, 0],
        [bx, by, 0],
        [bx, by, 1],
        [ax, ay, 1],
      ],
      [nx, ny, 0]
    )
  }
  addFace(
    [
      [-1, -1, 1],
      [1, -1, 1],
      [1, 1, 1],
      [-1, 1, 1],
    ],
    [0, 0, 1]
  )
  return new Float32Array(vertices)
}

const brightness = ([r, g, b]: Rgb) => 0.3 * r + 0.6 * g + 0.1 * b

type ProgramName =
  | "land"
  | "landDepth"
  | "stake"
  | "stakeDepth"
  | "sea"
  | "skylight"

interface Parts {
  programs: Record<ProgramName, Program>
  terrain: Terrain
  mesh: LandMesh
}

export class ReliefScene {
  private readonly programs: Parts["programs"]
  private readonly land: Mesh
  private readonly stake: Mesh
  private readonly quad: Mesh
  private readonly shadowMap: WebGLFramebuffer

  /** The box around the coast, and the outermost points along it. */
  private readonly bounds: Box
  private readonly outline: Vec3[]
  private readonly surroundings: Vec3[]
  private readonly landBox: readonly number[]
  private readonly seaBox: readonly number[]
  /** How high the land stands at each place. */
  private readonly ground: number[]

  private readonly pose = Object.fromEntries(
    POSE_KEYS.map((key) => [key, new Glide(0, 2.1)])
  ) as Record<keyof Pose, Glide>
  private readonly stakes: Glide[]
  private readonly leanX = new Glide(0, 0.9)
  private readonly leanY = new Glide(0, 0.9)
  private readonly pace = new Glide(1, 0.6)

  private readonly view = new Float32Array(16)
  private readonly sunView = new Float32Array(16)

  private palette: ReliefPalette
  private width = 1
  private height = 1
  private mast = 1
  private rest: Pose | null = null
  private place = 0
  private former = 0

  private clock = 0
  private drift = 0
  private sinceVisit = 0
  private sinceArrival = Infinity
  private hasArrived = false

  private frame = 0
  private lastFrame = 0
  private readonly pacer = new Pacer()

  constructor(
    private readonly gl: Gl,
    { programs, terrain, mesh }: Parts,
    private readonly options: ReliefOptions
  ) {
    this.programs = programs
    this.palette = options.palette
    this.stakes = options.places.map(() => new Glide(0, 0.7))
    if (options.still) this.clock = 60

    const { cols, rows, west, north, dx, dy } = terrain
    this.bounds = boundsOf(mesh.coast)
    this.outline = convexHull(mesh.coast).map(([x, y]) => [x, y, 0])
    this.ground = options.places.map(
      ({ x, y }) => RELIEF.base + RELIEF.peak * heightAt(terrain, x, y)
    )

    const east = west + (cols - 1) * dx
    const south = north - (rows - 1) * dy
    this.surroundings = [west, east].flatMap((x) =>
      [south, north].flatMap((y) => [0, CEILING].map((z): Vec3 => [x, y, z]))
    )
    // Each node sits at the centre of its texel, half a step in from the edge.
    const box = (margin: number) => [
      west - dx / 2 - margin,
      north + dy / 2 + margin,
      1 / (cols * dx + margin * 2),
      -1 / (rows * dy + margin * 2),
    ]
    this.landBox = box(0)
    this.seaBox = box(SEA_MARGIN)

    this.land = createMesh(gl, mesh.vertices, [3], mesh.indices)
    this.stake = createMesh(gl, buildStake(), [3, 3])
    this.quad = createMesh(gl, QUAD, [2])

    this.bakeSkylight(terrain)
    const depth = createTexture(
      gl,
      TEXTURE_UNITS.uShadows,
      SHADOW_SIZE,
      SHADOW_SIZE,
      {
        internal: gl.DEPTH_COMPONENT24,
        format: gl.DEPTH_COMPONENT,
        type: gl.UNSIGNED_INT,
      }
    )
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_COMPARE_MODE,
      gl.COMPARE_REF_TO_TEXTURE
    )
    this.shadowMap = createFramebuffer(gl, gl.DEPTH_ATTACHMENT, depth)
  }

  // --- Controls

  /** Glides to a place, lowers the old marker and raises its own. */
  visit(place: number) {
    this.former = this.place
    this.place = place
    this.sinceVisit = 0
    this.hasArrived = false
    this.aim()
    if (this.options.still) this.settle()
  }

  /** Leans the view towards the pointer; both axes run from -1 to 1. */
  lean(x: number, y: number) {
    this.leanX.target = clamp(x, -1, 1)
    this.leanY.target = clamp(y, -1, 1)
  }

  /** Stops the idle drift, so a link under the pointer holds still. */
  holdStill(held: boolean) {
    this.pace.target = held ? 0 : 1
  }

  setPalette(palette: ReliefPalette) {
    this.palette = palette
    this.draw()
  }

  resize(width: number, height: number, frame: ReliefFrame) {
    this.width = width
    this.height = height
    this.sizeCanvas()

    const { bounds } = this
    const box: Box = {
      left: (frame.x / width) * 2 - 1,
      right: ((frame.x + frame.width) / width) * 2 - 1,
      top: 1 - (frame.y / height) * 2,
      bottom: 1 - ((frame.y + frame.height) / height) * 2,
    }
    const centre = {
      x: (bounds.left + bounds.right) / 2,
      y: (bounds.bottom + bounds.top) / 2,
      shiftX: (box.left + box.right) / 2,
      shiftY: (box.bottom + box.top) / 2,
    }
    this.rest = fitToBox(
      { ...centre, yaw: CAMERA.yaw, pitch: CAMERA.pitch, distance: 48 },
      width / height,
      this.outline,
      box
    )
    this.aim()
    const scale = scaleAtDistance(this.rest.distance * CAMERA.zoom, height)
    this.mast = frame.mast / (scale * Math.cos(CAMERA.pitch))

    if (this.clock > 0) {
      for (const glide of Object.values(this.pose)) glide.jump(glide.target)
    } else {
      // Start as the flat outline: seen from straight above, at its size.
      const flat: Pose = {
        ...centre,
        yaw: 0,
        pitch: Math.PI / 2,
        distance: distanceForScale(
          Math.min(
            frame.width / (bounds.right - bounds.left),
            frame.height / (bounds.top - bounds.bottom)
          ),
          height
        ),
      }
      for (const key of POSE_KEYS) {
        const { target } = this.pose[key]
        this.pose[key].jump(flat[key])
        this.pose[key].target = target
      }
    }
    if (this.options.still) return this.settle()
    this.draw()
    if (this.hasArrived) this.arrive()
  }

  start() {
    if (this.frame || this.options.still) return
    this.lastFrame = performance.now()
    const loop = (now: number) => {
      this.frame = requestAnimationFrame(loop)
      const elapsed = (now - this.lastFrame) / 1000
      this.lastFrame = now
      if (this.pacer.observe(elapsed)) this.sizeCanvas()
      // A long gap means the tab was away; carry on from where it left off.
      this.advance(Math.min(0.05, elapsed))
      this.draw()
    }
    this.frame = requestAnimationFrame(loop)
  }

  stop() {
    cancelAnimationFrame(this.frame)
    this.frame = 0
  }

  dispose() {
    this.stop()
    this.gl.getExtension("WEBGL_lose_context")?.loseContext()
  }

  // --- Motion

  /** Points the camera at its resting pose, leaning towards the active place. */
  private aim() {
    const { rest } = this
    const place = this.options.places[this.place]
    if (!rest || !place) return
    const pose: Pose = {
      ...rest,
      x: rest.x + (place.x - rest.x) * PULL.x,
      y: rest.y + (place.y - rest.y) * PULL.y,
      yaw: rest.yaw + place.yaw,
      pitch: rest.pitch + place.pitch,
      distance: rest.distance * CAMERA.zoom,
    }
    // On a narrow page that could push the far coast off the canvas.
    const matrix = viewProjection(pose, this.width / this.height)
    const seen = boundsOf(this.outline.map((point) => project(matrix, point)))
    pose.shiftX += Math.max(0, -CANVAS_EDGE - seen.left)
    pose.shiftX -= Math.max(0, seen.right - CANVAS_EDGE)
    for (const key of POSE_KEYS) this.pose[key].target = pose[key]
  }

  /** Jumps to where everything was heading. */
  private settle() {
    if (!this.rest) return
    for (const glide of Object.values(this.pose)) glide.jump(glide.target)
    for (const [i, stake] of this.stakes.entries()) {
      stake.jump(i === this.place ? 1 : 0)
    }
    this.draw()
    this.arrive()
  }

  private arrive() {
    const pose = Object.fromEntries(
      POSE_KEYS.map((key) => [key, this.pose[key].target])
    ) as unknown as Pose
    const view = viewProjection(pose, this.width / this.height)
    this.hasArrived = true
    this.options.onArrive(this.tipIn(view, 1))
  }

  /** Moves everything on by this many seconds. */
  private advance(dt: number) {
    if (!this.rest) return
    this.clock += dt
    this.sinceVisit += dt
    this.sinceArrival += dt
    this.drift += dt * this.pace.step(dt)

    if (this.clock > OPENING.hold) {
      for (const glide of Object.values(this.pose)) glide.step(dt)
    }
    this.leanX.step(dt)
    this.leanY.step(dt)

    const active = this.stakes[this.place]!
    const isUp = this.clock > OPENING.firstArrival && this.sinceVisit > TRAVEL
    if (isUp && active.target === 0) this.sinceArrival = 0
    for (const stake of this.stakes) {
      stake.target = isUp && stake === active ? 1 : 0
      stake.step(dt)
    }

    if (!this.hasArrived && active.value > 0.86) this.arrive()
  }

  // --- Drawing

  private draw() {
    const { gl, programs, view } = this
    const place = this.options.places[this.place]
    if (!this.rest || !place) return

    this.lookAround()
    const uniforms = this.describe(place)

    // What the sun can see.
    gl.enable(gl.DEPTH_TEST)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowMap)
    gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE)
    gl.clear(gl.DEPTH_BUFFER_BIT)
    uniforms.uView = this.sunView
    programs.landDepth.use(uniforms)
    this.land.draw()
    this.drawStakes(programs.stakeDepth, uniforms, STAKE_SHADOW)

    // What the visitor sees.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    uniforms.uView = view
    programs.land.use(uniforms)
    this.land.draw()
    this.drawStakes(programs.stake, uniforms)
    programs.sea.use(uniforms)
    this.quad.draw()

    this.options.onTip(this.tipIn(view))
  }

  /** The land around a place rises and falls with its marker. */
  private lifted(place: number) {
    const { x, y } = this.options.places[place]!
    return [x, y, this.stakes[place]!.value * RELIEF.lift]
  }

  private drawStakes(program: Program, uniforms: Uniforms, limit = Infinity) {
    // Markers wait underground until the land around them has risen.
    const risen = clamp((this.clock - OPENING.firstArrival) / 0.5, 0, 1)
    if (risen === 0) return
    for (const [i, { x, y }] of this.options.places.entries()) {
      const top = Math.min(this.stakeTop(i), this.ground[i]! + limit) * risen
      program.use({ ...uniforms, uStake: [x, y, STAKE.half, top] })
      this.stake.draw()
    }
  }

  private stakeTop(place: number, up = this.stakes[place]!.value) {
    return this.ground[place]! + STAKE.idle + (this.mast - STAKE.idle) * up
  }

  /** Where a camera sees the top of the active marker, raised this far. */
  private tipIn(view: Float32Array, up?: number): Tip {
    const { width, height } = this
    const { x, y } = this.options.places[this.place]!
    const top = this.stakeTop(this.place, up)
    const corners = [-STAKE.half, STAKE.half].flatMap((i) =>
      [-STAKE.half, STAKE.half].map((j) => project(view, [x + i, y + j, top]))
    )
    const box = boundsOf(corners)
    const [headX, headY] = project(view, [x, y, top])
    const [footX, footY] = project(view, [x, y, 0])
    return {
      left: ((box.left + 1) / 2) * width,
      right: ((box.right + 1) / 2) * width,
      y: ((1 - box.top) / 2) * height,
      lean: ((footX - headX) * width) / ((headY - footY) * height),
    }
  }

  /** Works out the camera for this instant, sway and lean included. */
  private lookAround() {
    const pose = Object.fromEntries(
      POSE_KEYS.map((key) => [key, this.pose[key].value])
    ) as unknown as Pose
    // Straight down there is nothing to orbit, so the sway fades in with tilt.
    const tilt = clamp((Math.PI / 2 - pose.pitch) / 0.6, 0, 1)
    const { drift, leanX, leanY } = this
    pose.yaw += tilt * (Math.sin(drift * 0.29) * 0.05 - leanX.value * 0.08)
    pose.pitch +=
      tilt * (Math.sin(drift * 0.21 + 1) * 0.02 + leanY.value * 0.045)
    viewProjection(pose, this.width / this.height, this.view)
  }

  private describe(place: ReliefPlace): Uniforms {
    const { palette } = this
    const azimuth = SUN.azimuth + Math.sin(this.drift * 0.17) * 0.16
    const level = Math.cos(SUN.altitude)
    const sun: Vec3 = [
      Math.cos(azimuth) * level,
      Math.sin(azimuth) * level,
      Math.sin(SUN.altitude),
    ]
    sunProjection(sun, this.surroundings, this.sunView)

    const age = this.sinceArrival
    const first = this.options.places[0]!
    const isDarkInk = brightness(palette.ink) < brightness(palette.ground)
    const pen = isDarkInk ? PENS.dark : PENS.pale
    return {
      uBase: RELIEF.base,
      uPeak: RELIEF.peak,
      uSwell: RELIEF.swell,
      uSpacing: RELIEF.spacing,
      uPixel: this.gl.canvas.width / this.width,
      uRise: [first.x, first.y, this.clock - OPENING.hold, OPENING.spread],
      uActive: this.lifted(this.place),
      uFormer:
        this.former === this.place ? [0, 0, 0] : this.lifted(this.former),
      uReach: RELIEF.reach,
      uRipple: [
        place.x,
        place.y,
        11 * (1 - Math.exp(-age * 0.75)),
        age < 6 ? 0.75 * Math.exp(-age * 1.25) * Math.min(1, age * 6) : 0,
      ],
      uLandBox: this.landBox,
      uSeaBox: this.seaBox,
      uSunView: this.sunView,
      uSun: sun,
      uInk: palette.ink,
      uGround: palette.ground,
      uSignal: palette.signal,
      uDarkInk: isDarkInk ? 1 : 0,
      uWeights: pen.land,
      uSea: pen.sea,
    }
  }

  /** Two device pixels per CSS pixel keeps the lines fine on any screen. */
  private sizeCanvas() {
    const { canvas } = this.gl
    const ratio = clamp(globalThis.devicePixelRatio || 1, 1.5, 2)
    canvas.width = Math.round(this.width * ratio * this.pacer.sharpness)
    canvas.height = Math.round(this.height * ratio * this.pacer.sharpness)
  }

  /** How much open sky each point sees never changes, so it is drawn once. */
  private bakeSkylight({ cols, rows, shore, height }: Terrain) {
    const { gl } = this
    const nodes = new Float32Array(cols * rows * 2)
    for (let i = 0; i < cols * rows; i++) {
      nodes[i * 2] = shore[i]!
      nodes[i * 2 + 1] = height[i]!
    }
    createTexture(
      gl,
      TEXTURE_UNITS.uGrid,
      cols,
      rows,
      { internal: gl.RG16F, format: gl.RG, type: gl.FLOAT },
      nodes
    )

    const across = Math.round(SKYLIGHT_DETAIL / this.seaBox[2]!)
    const down = Math.round(SKYLIGHT_DETAIL / -this.seaBox[3]!)
    const skylight = createTexture(gl, TEXTURE_UNITS.uSkylight, across, down, {
      internal: gl.R8,
      format: gl.RED,
      type: gl.UNSIGNED_BYTE,
    })
    const target = createFramebuffer(gl, gl.COLOR_ATTACHMENT0, skylight)
    gl.viewport(0, 0, across, down)
    this.programs.skylight.use({
      uLandBox: this.landBox,
      uSeaBox: this.seaBox,
      uBase: RELIEF.base,
      uPeak: RELIEF.peak,
    })
    this.quad.draw()
    gl.deleteFramebuffer(target)
  }
}

/**
 * Gets a scene ready without holding the page up. Resolves to null where there
 * is no WebGL 2, or only a software imitation of it that would crawl.
 */
export async function createReliefScene(
  canvas: HTMLCanvasElement,
  options: ReliefOptions
): Promise<ReliefScene | null> {
  const gl = canvas.getContext("webgl2", {
    antialias: true,
    failIfMajorPerformanceCaveat: true,
  })
  if (!gl) return null

  const compiling = compilePrograms(gl, {
    land: [landVertex, landFragment],
    landDepth: [landVertex, depthFragment],
    stake: [stakeVertex, stakeFragment],
    stakeDepth: [stakeVertex, depthFragment],
    sea: [seaVertex, seaFragment],
    skylight: [skylightVertex, skylightFragment],
  })
  const terrain = await finishInSlices(loadTerrain())
  const mesh = await finishInSlices(buildLandMesh(terrain))
  const programs = await compiling
  await pause()
  return new ReliefScene(gl, { programs, terrain, mesh }, options)
}
