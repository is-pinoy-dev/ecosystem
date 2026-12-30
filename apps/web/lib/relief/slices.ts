/** Work that can be paused at every `yield`. */
export type Sliced<T> = Generator<void, T, void>

/** Does it all in one go. */
export function finish<T>(work: Sliced<T>): T {
  for (;;) {
    const step = work.next()
    if (step.done) return step.value
  }
}

export const pause = (milliseconds = 0) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds))

/** Milliseconds: long enough to get somewhere, too short to hold up a tap. */
const SLICE = 6

/** Does it a slice at a time, so a page stays responsive throughout. */
export async function finishInSlices<T>(work: Sliced<T>): Promise<T> {
  await pause()
  let started = performance.now()
  for (;;) {
    const step = work.next()
    if (step.done) return step.value
    if (performance.now() - started < SLICE) continue
    await pause()
    started = performance.now()
  }
}
