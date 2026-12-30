const WINDOW = 45
const TOO_SLOW = 1 / 40
const CUT = 0.72

/**
 * Trades sharpness for smoothness on a device that cannot have both.
 *
 * A low frame rate is not always the map's doing: phones cap it to save power,
 * and browsers do for pages in the background. So a cut that does not speed
 * things up is undone, and that settles the matter.
 */
export class Pacer {
  sharpness = 1
  private frames = 0
  private seconds = 0
  private beforeCut: number | null = null
  private isSettled = false

  /** Takes the time since the last frame; returns whether sharpness changed. */
  observe(elapsed: number): boolean {
    // Anything this long is a tab coming back, not a slow frame.
    if (this.isSettled || elapsed > 0.25) return false
    this.seconds += elapsed
    if (++this.frames < WINDOW) return false
    const average = this.seconds / this.frames
    this.frames = this.seconds = 0

    if (this.beforeCut !== null && average > this.beforeCut * 0.85) {
      this.sharpness /= CUT
      this.isSettled = true
      return true
    }
    this.beforeCut = null
    if (average < TOO_SLOW || this.sharpness < 0.6) return false
    this.beforeCut = average
    this.sharpness *= CUT
    return true
  }
}
