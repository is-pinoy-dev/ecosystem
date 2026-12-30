import type { ReliefPalette, Rgb } from "./scene"

/** Colour tokens are hex, which a CSS minifier may have shortened. */
export function parseHex(value: string): Rgb {
  const hex = value.trim().replace("#", "")
  const pairs = hex.length === 3 ? hex.replace(/./g, "$&$&") : hex
  const channel = (at: number) => parseInt(pairs.slice(at, at + 2), 16) / 255
  return [channel(0), channel(2), channel(4)]
}

/** The map is drawn in the theme's own text, surface and brand colours. */
export function readPalette(element: Element): ReliefPalette {
  const styles = getComputedStyle(element)
  const colour = (token: string) => parseHex(styles.getPropertyValue(token))
  return {
    ink: colour("--foreground"),
    ground: colour("--card"),
    signal: colour("--primary"),
  }
}
