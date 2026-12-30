/** The little WebGL the relief map needs, with the ceremony kept out of its way. */

import { pause } from "./slices"

export type Gl = WebGL2RenderingContext

export type Uniforms = Record<string, number | readonly number[] | Float32Array>

/** Every program reads the same texture from the same unit. */
export const TEXTURE_UNITS = { uGrid: 0, uSkylight: 1, uShadows: 2 } as const

export class Program {
  private readonly uniforms = new Map<string, WebGLUniformLocation>()

  constructor(
    private readonly gl: Gl,
    private readonly handle: WebGLProgram
  ) {
    const count = gl.getProgramParameter(handle, gl.ACTIVE_UNIFORMS) as number
    gl.useProgram(handle)
    for (let i = 0; i < count; i++) {
      const { name } = gl.getActiveUniform(handle, i)!
      const location = gl.getUniformLocation(handle, name)!
      if (name in TEXTURE_UNITS) {
        const unit = TEXTURE_UNITS[name as keyof typeof TEXTURE_UNITS]
        gl.uniform1i(location, unit)
      } else {
        this.uniforms.set(name, location)
      }
    }
  }

  /** Makes this the current program. Uniforms it does not have are ignored. */
  use(uniforms: Uniforms) {
    const { gl } = this
    gl.useProgram(this.handle)
    for (const name in uniforms) {
      const location = this.uniforms.get(name)
      if (!location) continue
      const value = uniforms[name]!
      if (typeof value === "number") gl.uniform1f(location, value)
      else if (value.length === 3) gl.uniform3fv(location, value)
      else if (value.length === 4) gl.uniform4fv(location, value)
      else gl.uniformMatrix4fv(location, false, value)
    }
  }
}

/**
 * Compiles every program before asking after any of them, so a browser that can
 * do the work in parallel, off the main thread, gets the chance to.
 */
export async function compilePrograms<Name extends string>(
  gl: Gl,
  sources: Record<Name, readonly [vertex: string, fragment: string]>
): Promise<Record<Name, Program>> {
  const linked = Object.entries<readonly [string, string]>(sources).map(
    ([name, [vertex, fragment]]) => {
      const handle = gl.createProgram()
      for (const [kind, source] of [
        [gl.VERTEX_SHADER, vertex],
        [gl.FRAGMENT_SHADER, fragment],
      ] as const) {
        const shader = gl.createShader(kind)!
        gl.shaderSource(shader, source)
        gl.compileShader(shader)
        gl.attachShader(handle, shader)
      }
      gl.linkProgram(handle)
      return { name, handle }
    }
  )

  const parallel = gl.getExtension("KHR_parallel_shader_compile")
  const isCompiling = ({ handle }: { handle: WebGLProgram }) =>
    parallel !== null &&
    gl.getProgramParameter(handle, parallel.COMPLETION_STATUS_KHR) === false
  while (!gl.isContextLost() && linked.some(isCompiling)) await pause(10)

  const programs: Partial<Record<string, Program>> = {}
  for (const { name, handle } of linked) {
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) {
      const logs = (gl.getAttachedShaders(handle) ?? []).map((shader) =>
        gl.getShaderInfoLog(shader)
      )
      throw new Error(
        [`Could not link ${name}.`, gl.getProgramInfoLog(handle), ...logs]
          .filter(Boolean)
          .join("\n")
      )
    }
    programs[name] = new Program(gl, handle)
    await pause()
  }
  return programs as Record<Name, Program>
}

export interface TextureFormat {
  internal: number
  format: number
  type: number
}

export function createTexture(
  gl: Gl,
  unit: number,
  width: number,
  height: number,
  { internal, format, type }: TextureFormat,
  pixels: ArrayBufferView | null = null
): WebGLTexture {
  const texture = gl.createTexture()
  const target = gl.TEXTURE_2D
  gl.activeTexture(gl.TEXTURE0 + unit)
  gl.bindTexture(target, texture)
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
  gl.texImage2D(target, 0, internal, width, height, 0, format, type, pixels)
  gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  return texture
}

export function createFramebuffer(
  gl: Gl,
  attachment: number,
  texture: WebGLTexture
): WebGLFramebuffer {
  const framebuffer = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, attachment, gl.TEXTURE_2D, texture, 0)
  return framebuffer
}

export interface Mesh {
  draw(): void
}

/** `attributes` lists how many of each vertex's numbers go to each input. */
export function createMesh(
  gl: Gl,
  vertices: Float32Array<ArrayBuffer>,
  attributes: number[],
  indices?: Uint32Array<ArrayBuffer>
): Mesh {
  const size = attributes.reduce((sum, width) => sum + width, 0)
  const bytes = Float32Array.BYTES_PER_ELEMENT
  const layout = gl.createVertexArray()
  gl.bindVertexArray(layout)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW)
  let offset = 0
  for (const [i, width] of attributes.entries()) {
    gl.vertexAttribPointer(i, width, gl.FLOAT, false, size * bytes, offset)
    gl.enableVertexAttribArray(i)
    offset += width * bytes
  }
  if (indices) {
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)
  }
  const count = indices?.length ?? vertices.length / size
  return {
    draw() {
      gl.bindVertexArray(layout)
      if (indices) gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0)
      else gl.drawArrays(gl.TRIANGLES, 0, count)
    },
  }
}
