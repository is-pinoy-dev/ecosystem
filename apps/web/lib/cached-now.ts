import { cacheLife } from "next/cache"

/**
 * The current time, to within the hour.
 *
 * A prerendered page cannot read the clock directly: Next.js has no way to tell
 * how long the answer stays good, and fails the build rather than freeze it.
 * Caching the read says so — the weekly showcase rotation and the contribution
 * grid's current week only need to be right to the hour.
 */
export async function cachedNow(): Promise<Date> {
  "use cache"
  cacheLife("hours")

  return new Date()
}
