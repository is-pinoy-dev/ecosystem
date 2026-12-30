/** Camera and motion maths for the relief map. No WebGL in here. */

import { boundsOf, dot, type Box, type Point, type Vec3 } from "./geometry"

/** A long lens: enough perspective to feel solid, too little to distort. */
const TAN_HALF_VIEW = Math.tan((20 * Math.PI) / 360)

/** Half the depth of the scene, so depth precision is spent only on the model. */
const SCENE_REACH = 16

export interface Pose {
  /** The ground point in the middle of the lens. */
  x: number
  y: number
  /** Radians. Yaw turns the view, and a pitch of π/2 looks straight down. */
  yaw: number
  pitch: number
  distance: number
  /** Slides the finished picture, in half canvas widths and heights. */
  shiftX: number
  shiftY: number
}

export const POSE_KEYS = [
  "x",
  "y",
  "yaw",
  "pitch",
  "distance",
  "shiftX",
  "shiftY",
] as const satisfies readonly (keyof Pose)[]

/** Column-major world-to-clip matrix, ready for `uniformMatrix4fv`. */
export function viewProjection(
  { x, y, yaw, pitch, distance, shiftX, shiftY }: Pose,
  aspect: number,
  out = new Float32Array(16)
): Float32Array {
  const [cy, sy] = [Math.cos(yaw), Math.sin(yaw)]
  const [cp, sp] = [Math.cos(pitch), Math.sin(pitch)]
  const right: Vec3 = [cy, sy, 0]
  const up: Vec3 = [-sy * sp, cy * sp, cp]
  const ahead: Vec3 = [-sy * cp, cy * cp, -sp]
  const eye: Vec3 = [
    x - ahead[0] * distance,
    y - ahead[1] * distance,
    -ahead[2] * distance,
  ]

  const near = Math.max(0.5, distance - SCENE_REACH)
  const far = distance + SCENE_REACH
  const across = 1 / (TAN_HALF_VIEW * aspect)
  const along = 1 / TAN_HALF_VIEW
  const depth = (far + near) / (far - near)

  for (let i = 0; i < 3; i++) {
    out[i * 4] = right[i]! * across + ahead[i]! * shiftX
    out[i * 4 + 1] = up[i]! * along + ahead[i]! * shiftY
    out[i * 4 + 2] = ahead[i]! * depth
    out[i * 4 + 3] = ahead[i]!
  }
  for (let row = 0; row < 4; row++) {
    out[12 + row] = -(
      eye[0] * out[row]! +
      eye[1] * out[4 + row]! +
      eye[2] * out[8 + row]!
    )
  }
  out[14]! -= (2 * far * near) / (far - near)
  return out
}

/** Where a scene point lands on the canvas, from -1 to 1 on both axes. */
export function project(matrix: Float32Array, [x, y, z]: Vec3): Point {
  const row = (r: number) =>
    matrix[r]! * x + matrix[4 + r]! * y + matrix[8 + r]! * z + matrix[12 + r]!
  const w = row(3)
  return [row(0) / w, row(1) / w]
}

/** The matrix a sun pointing along `towards` would photograph the scene with. */
export function sunProjection(
  towards: Vec3,
  corners: readonly Vec3[],
  out = new Float32Array(16)
): Float32Array {
  const level = Math.hypot(towards[0], towards[1])
  const right: Vec3 = [-towards[1] / level, towards[0] / level, 0]
  const up: Vec3 = [
    -towards[2] * right[1],
    towards[2] * right[0],
    towards[0] * right[1] - towards[1] * right[0],
  ]
  const axes: Vec3[] = [right, up, [-towards[0], -towards[1], -towards[2]]]
  out.fill(0)
  out[15] = 1
  for (const [row, axis] of axes.entries()) {
    const reach = corners.map((corner) => dot(corner, axis))
    const low = Math.min(...reach)
    const high = Math.max(...reach)
    const scale = 2 / (high - low)
    for (let i = 0; i < 3; i++) out[i * 4 + row] = axis[i]! * scale
    out[12 + row] = -((high + low) / 2) * scale
  }
  return out
}

/**
 * Backs the camera off until every point fits the box, then centres them in it.
 * The box is in canvas units, from -1 to 1 on both axes.
 */
export function fitToBox(
  pose: Pose,
  aspect: number,
  points: readonly Vec3[],
  box: Box
): Pose {
  const fitted = { ...pose, shiftX: 0, shiftY: 0 }
  const measure = () => {
    const matrix = viewProjection(fitted, aspect)
    return boundsOf(points.map((point) => project(matrix, point)))
  }
  for (let round = 0; round < 6; round++) {
    const seen = measure()
    fitted.distance *= Math.max(
      (seen.right - seen.left) / (box.right - box.left),
      (seen.top - seen.bottom) / (box.top - box.bottom)
    )
  }
  const seen = measure()
  fitted.shiftX = (box.left + box.right - seen.left - seen.right) / 2
  fitted.shiftY = (box.bottom + box.top - seen.bottom - seen.top) / 2
  return fitted
}

/** How much canvas one scene unit spans, seen square on from this far away. */
export function scaleAtDistance(distance: number, canvasHeight: number) {
  return canvasHeight / (2 * TAN_HALF_VIEW * distance)
}

/** The other way around: where to stand for a unit to span this much. */
export function distanceForScale(pixelsPerUnit: number, canvasHeight: number) {
  return canvasHeight / (2 * TAN_HALF_VIEW * pixelsPerUnit)
}

/**
 * A value that glides to its target. Two stages in a row, so it eases into a
 * move as softly as it eases out, and can be redirected halfway without a jolt.
 */
export class Glide {
  value: number
  target: number
  private lead: number
  private speed = 0

  constructor(
    start: number,
    private readonly seconds: number
  ) {
    this.value = this.target = this.lead = start
  }

  jump(to: number) {
    this.value = this.target = this.lead = to
    this.speed = 0
  }

  step(dt: number) {
    this.lead +=
      (this.target - this.lead) * (1 - Math.exp((-3 * dt) / this.seconds))
    // A critically damped spring, solved exactly so any frame rate agrees.
    const stiffness = 4 / this.seconds
    const offset = this.value - this.lead
    const drift = (this.speed + stiffness * offset) * dt
    const decay = Math.exp(-stiffness * dt)
    this.value = this.lead + (offset + drift) * decay
    this.speed = (this.speed - stiffness * drift) * decay
    return this.value
  }
}
