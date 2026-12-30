import type { Metadata } from "next"

/**
 * The Open Graph fields every page shares.
 *
 * Next replaces a parent's `openGraph` with the child's instead of merging the
 * two, so a page that sets its own title loses these unless it spreads them back
 * in. Each page adds its own `url`, matching its canonical.
 */
export const sharedOpenGraph = {
  type: "website",
  locale: "en_PH",
  siteName: "is-pinoy.dev",
} satisfies Metadata["openGraph"]
