import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { RegisteredSubdomain } from "@/lib/subdomains"
import type { ShowcaseScreenshot } from "@/lib/screenshot-manifest"
import type { ShowcaseVisitSummary } from "@/lib/visit-count"

const getRegisteredSubdomains = vi.fn()
const getScreenshotManifest = vi.fn()
const getCapturedSubdomains = vi.fn()
const getShowcaseVisits = vi.fn()

vi.mock("next/cache", () => ({ cacheLife: () => {} }))
vi.mock("@/lib/subdomains", () => ({ getRegisteredSubdomains }))
vi.mock("@/lib/screenshot-manifest", () => ({ getScreenshotManifest }))
vi.mock("@/lib/captured-subdomains", () => ({ getCapturedSubdomains }))
vi.mock("@/lib/visits", () => ({ getShowcaseVisits }))
vi.mock("@/lib/hidden-sites", () => ({
  isHiddenSite: (subdomain: string) => subdomain === "offline",
}))

const { ShowcaseGrid, ShowcaseHighlights } = await import("./showcase-grid")

function entry(
  subdomain: string,
  github: string,
  overrides: Partial<RegisteredSubdomain> = {}
): RegisteredSubdomain {
  return {
    subdomain,
    owner: { github },
    records: {},
    portfolio: null,
    createdOn: "2026-01-01T00:00:00Z",
    updatedOn: "2026-01-01T00:00:00Z",
    ...overrides,
  }
}

function capture(subdomain: string): ShowcaseScreenshot {
  return {
    portfolioId: subdomain,
    subdomain,
    ownerGithub: "owner",
    screenshotStatus: "ready",
    screenshotKey: `showcase/${subdomain}/preview-v1.jpeg`,
    screenshotUrl: `https://cdn.is-pinoy.dev/showcase/${subdomain}/preview-v1.jpeg`,
    screenshotCapturedAt: "2026-01-01T00:00:00Z",
    screenshotRequestedAt: null,
    screenshotFailureReason: null,
    screenshotRetryCount: 0,
    screenshotVersion: 1,
  }
}

/** The subdomains a rendered surface names, in the order it named them. */
function orderOf(html: string): string[] {
  return [
    ...html.matchAll(/href="https:\/\/([a-z0-9-]+)\.is-pinoy\.dev"/g),
  ].map((match) => match[1]!)
}

async function render(element: Promise<React.ReactElement>): Promise<string> {
  return renderToStaticMarkup(await element)
}

// Registry order is newest-first; `alpha` is the most recently claimed.
const REGISTRY = [
  entry("alpha", "one"),
  entry("bravo", "two"),
  entry("charlie", "three"),
  entry("delta", "four"),
  entry("echo", "five"),
]

/** Manifest holding a ready capture for each named subdomain. */
function captures(...subdomains: string[]): Map<string, ShowcaseScreenshot> {
  return new Map(subdomains.map((name) => [name, capture(name)]))
}

/** Visit totals as lib/visits returns them, one entry per named subdomain. */
function visits(
  totals: Record<string, number>
): Map<string, ShowcaseVisitSummary> {
  return new Map(
    Object.entries(totals).map(([subdomain, total]) => [
      subdomain,
      { total, windowDays: 30, through: "2026-01-18" },
    ])
  )
}

/**
 * A Monday whose rotation window starts at the head of a five-entry pool. The
 * section rotates weekly, so every expectation here is anchored to a fixed
 * clock rather than to whenever the suite happens to run.
 */
const WEEK_ONE = new Date("2026-01-19T00:00:00Z")
const WEEK_TWO = new Date("2026-01-26T00:00:00Z")

describe("ShowcaseHighlights", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(WEEK_ONE)
    getRegisteredSubdomains.mockResolvedValue(REGISTRY)
    getScreenshotManifest.mockResolvedValue(
      captures(...REGISTRY.map((e) => e.subdomain))
    )
    // The og Worker answered and knows of no captures, so every expectation
    // below rests on the manifest unless it says otherwise.
    getCapturedSubdomains.mockResolvedValue(new Set())
    // Collection is configured but has stored nothing, so no card mentions
    // visits unless the test says it should.
    getShowcaseVisits.mockResolvedValue(new Map())
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("shows the newest captured entries in registry order", async () => {
    const html = await render(ShowcaseHighlights())

    expect(orderOf(html)).toEqual(["bravo", "charlie", "delta", "echo"])
  })

  it("leads with the captures among the week's entries, not outside them", async () => {
    // `alpha` is captured but is not one of this week's four, and a capture is
    // not a way into the section — the calendar decides who is featured. Of
    // the four it did choose, `delta` is the one with a real screenshot, so it
    // leads; the rest are presented through a generated OG card.
    getScreenshotManifest.mockResolvedValue(captures("alpha", "delta"))

    const html = await render(ShowcaseHighlights())

    expect(orderOf(html)).toEqual(["delta", "bravo", "charlie", "echo"])
  })

  it("does not float a captured entry ahead of an older captured one", async () => {
    // Captures lead the week's four, but among themselves they hold their
    // rotation order — being photographed is not a way to jump the queue.
    getScreenshotManifest.mockResolvedValue(
      captures("charlie", "delta", "alpha")
    )

    const html = await render(ShowcaseHighlights())

    expect(orderOf(html)).toEqual(["charlie", "delta", "bravo", "echo"])
  })

  it("counts a capture the og worker knows about but the manifest does not", async () => {
    // The card images resolve captures through that Worker, so anything it can
    // photograph belongs on the landing page even when the manifest — a second
    // path, behind a shared secret — comes back empty.
    getScreenshotManifest.mockResolvedValue(new Map())
    getCapturedSubdomains.mockResolvedValue(new Set(["bravo", "charlie"]))

    const html = await render(ShowcaseHighlights())

    expect(orderOf(html)).toEqual(["bravo", "charlie", "delta", "echo"])
  })

  it("shows the newest entries when neither source can answer", async () => {
    // A failure to ask is ours, not news about the community: reporting it as
    // "no previews yet" would empty the section over an outage.
    getScreenshotManifest.mockResolvedValue(new Map())
    getCapturedSubdomains.mockResolvedValue(null)

    const html = await render(ShowcaseHighlights())

    expect(orderOf(html)).toEqual(["bravo", "charlie", "delta", "echo"])
  })

  it("keeps filtering on the manifest when the og worker cannot answer", async () => {
    getScreenshotManifest.mockResolvedValue(captures("delta"))
    getCapturedSubdomains.mockResolvedValue(null)

    const html = await render(ShowcaseHighlights())

    // `delta` still leads on the manifest's word alone.
    expect(orderOf(html)).toEqual(["delta", "bravo", "charlie", "echo"])
  })

  it("holds the same entries for the rest of the week", async () => {
    const monday = await render(ShowcaseHighlights())
    vi.setSystemTime(new Date("2026-01-25T23:59:59Z"))
    const sunday = await render(ShowcaseHighlights())

    expect(orderOf(sunday)).toEqual(orderOf(monday))
  })

  it("features different entries the following week", async () => {
    const first = orderOf(await render(ShowcaseHighlights()))
    vi.setSystemTime(WEEK_TWO)
    const second = orderOf(await render(ShowcaseHighlights()))

    expect(first).toEqual(["bravo", "charlie", "delta", "echo"])
    expect(second).toEqual(["alpha", "bravo", "charlie", "delta"])
  })

  it("still turns over on a week when four or fewer sites are captured", async () => {
    // The regression this guards: rotating only the captures and then padding
    // with a fixed slice of the registry left the whole section frozen for as
    // long as the screenshot worker was behind — four captures is not enough
    // to rotate, and the pad never moved. Both tiers advance now.
    getScreenshotManifest.mockResolvedValue(captures("alpha", "bravo"))

    const first = orderOf(await render(ShowcaseHighlights()))
    vi.setSystemTime(WEEK_TWO)
    const second = orderOf(await render(ShowcaseHighlights()))

    expect(second).not.toEqual(first)
    // The two captures still lead both weeks; it is the fill that turned over.
    expect(second.slice(0, 2)).toEqual(["alpha", "bravo"])
  })

  it("does not reshuffle the week's entries when somebody claims a subdomain", async () => {
    // Rotation advances by index, so it needs a running order that only grows
    // at the end. The registry is sorted newest-first, and rotating over that
    // put every entry one place along the moment a claim landed — turning the
    // section over mid-week, on a registration rather than on the calendar.
    const before = orderOf(await render(ShowcaseHighlights()))

    getRegisteredSubdomains.mockResolvedValue([
      entry("foxtrot", "six", { createdOn: "2026-06-01T00:00:00Z" }),
      ...REGISTRY,
    ])
    getScreenshotManifest.mockResolvedValue(
      captures("foxtrot", ...REGISTRY.map((e) => e.subdomain))
    )

    expect(orderOf(await render(ShowcaseHighlights()))).toEqual(before)
  })

  it("does not change the week's entries when the worker captures a site", async () => {
    // The screenshot worker runs on its own schedule, not the calendar. While
    // a capture decided who was eligible, a Wednesday retry swapped one site
    // out of the section and another in — so the set is settled without it.
    getScreenshotManifest.mockResolvedValue(captures("alpha", "bravo"))
    const before = orderOf(await render(ShowcaseHighlights()))

    vi.setSystemTime(new Date("2026-01-21T12:00:00Z"))
    getScreenshotManifest.mockResolvedValue(
      captures("alpha", "bravo", "charlie")
    )
    const after = orderOf(await render(ShowcaseHighlights()))

    expect([...after].sort()).toEqual([...before].sort())
    // Newly photographed, `charlie` may move up among the same four — what it
    // cannot do is displace one of them.
    expect(after).toContain("charlie")
  })

  it("does not change the week's entries when a capture source goes down", async () => {
    getScreenshotManifest.mockResolvedValue(captures("alpha", "bravo"))
    const before = orderOf(await render(ShowcaseHighlights()))

    // Both sources unreachable mid-week: an outage of ours is not a reason to
    // hand the visitor a different set of sites.
    vi.setSystemTime(new Date("2026-01-22T09:00:00Z"))
    getScreenshotManifest.mockResolvedValue(new Map())
    getCapturedSubdomains.mockResolvedValue(null)

    expect([...orderOf(await render(ShowcaseHighlights()))].sort()).toEqual(
      [...before].sort()
    )
  })

  it("keeps captured entries ahead of the OG-preview cards every week", async () => {
    // Whichever four the calendar picks, the ones with a real screenshot lead
    // them — so the wide featured slot shows a site rather than a generated
    // card whenever the week has one to show.
    const capturedNames = ["alpha", "charlie", "delta"]
    getScreenshotManifest.mockResolvedValue(captures(...capturedNames))

    for (const week of [WEEK_ONE, WEEK_TWO]) {
      vi.setSystemTime(week)
      const shown = orderOf(await render(ShowcaseHighlights()))
      const withCapture = shown.filter((name) => capturedNames.includes(name))

      expect(shown.slice(0, withCapture.length)).toEqual(withCapture)
    }
  })

  it("does not rotate the showcase grid", async () => {
    // Rotation is a landing-page affordance; /showcase stays a stable list.
    const first = orderOf(await render(ShowcaseGrid()))
    vi.setSystemTime(WEEK_TWO)
    const second = orderOf(await render(ShowcaseGrid()))

    expect(second).toEqual(first)
  })

  it("keeps every registered entry in the showcase grid", async () => {
    // Only the landing page is filtered — /showcase still lists everyone.
    getScreenshotManifest.mockResolvedValue(captures("alpha"))

    const html = await render(ShowcaseGrid())

    expect(orderOf(html)).toEqual([
      "alpha",
      "bravo",
      "charlie",
      "delta",
      "echo",
    ])
  })

  it("labels each card by who built what the subdomain points at", async () => {
    getRegisteredSubdomains.mockResolvedValue([
      entry("alpha", "one", { portfolio: { template: "terminal" } }),
      entry("bravo", "two", {
        records: { CNAME: { value: "bravo.github.io" } },
      }),
      entry("charlie", "three", {
        records: { CNAME: { value: "abc.vercel-dns-017.com." } },
      }),
    ])

    const html = await render(ShowcaseGrid())

    expect(html).toContain("GitHub Profile")
    // The other two are sites their owners built, on hosts the showcase does
    // not name — both read the same.
    expect(html.match(/Portfolio</g)).toHaveLength(2)
  })

  it("shows each card's visit total on both surfaces", async () => {
    getShowcaseVisits.mockResolvedValue(visits({ bravo: 1240 }))

    const [grid, highlights] = await Promise.all([
      render(ShowcaseGrid()),
      render(ShowcaseHighlights()),
    ])

    // Compact past a thousand on both, with the exact figure and the day it
    // runs to behind it.
    expect(grid).toContain("1.2K visits")
    expect(highlights).toContain("1.2K visits")
    for (const html of [grid, highlights]) {
      expect(html).toContain(
        "1,240 visits in the last 30 days (through 2026-01-18)"
      )
    }
  })

  it("states the window it covers on every surface that shows a figure", async () => {
    getShowcaseVisits.mockResolvedValue(visits({ bravo: 1240 }))

    const [grid, highlights] = await Promise.all([
      render(ShowcaseGrid()),
      render(ShowcaseHighlights()),
    ])

    // A total with no window attached reads as all-time, and a tooltip is no
    // answer on a phone. The grid says it once above cards too narrow to
    // repeat it on; the landing card says it on the figure itself.
    expect(grid).toContain("Visits · last 30 days")
    expect(highlights).toContain("1.2K visits · 30d")
  })

  it("leaves the window unsaid when no card carries a figure", async () => {
    const html = await render(ShowcaseGrid())

    expect(html).not.toContain("Visits · last 30 days")
  })

  it("says nothing about visits for a subdomain with no total", async () => {
    // `bravo` opted out of collection, or has simply never been collected —
    // either way the card must not invent a figure or draw an empty one.
    getShowcaseVisits.mockResolvedValue(visits({ alpha: 1240 }))

    const html = await render(ShowcaseGrid())
    const counted = [...html.matchAll(/visits in the last/g)]

    expect(counted).toHaveLength(1)
  })

  it("drops a zero rather than printing it under somebody's site", async () => {
    getShowcaseVisits.mockResolvedValue(visits({ alpha: 0 }))

    const html = await render(ShowcaseGrid())

    expect(html).not.toContain("0 visits")
    expect(html).not.toMatch(/\d(?:[\d,.K])* visits/)
  })

  it("renders cards unchanged when the totals cannot be read", async () => {
    // An unreachable analytics database is our problem, not news for a
    // visitor: the cards lose a figure and nothing else.
    getShowcaseVisits.mockResolvedValue(null)

    const html = await render(ShowcaseGrid())

    expect(orderOf(html)).toEqual([
      "alpha",
      "bravo",
      "charlie",
      "delta",
      "echo",
    ])
    expect(html).not.toMatch(/\d(?:[\d,.K])* visits/)
  })

  it("defaults to newest even when visit totals are available", async () => {
    getShowcaseVisits.mockResolvedValue(visits({ delta: 90_000, bravo: 12 }))

    const html = await render(ShowcaseGrid())

    expect(orderOf(html)).toEqual([
      "alpha",
      "bravo",
      "charlie",
      "delta",
      "echo",
    ])
  })

  it("sorts measured sites by visits and leaves unmeasured sites afterward", async () => {
    getShowcaseVisits.mockResolvedValue(
      visits({ alpha: 1_200, bravo: 400, delta: 90_000 })
    )

    const html = await render(ShowcaseGrid({ sort: "visits" }))

    expect(orderOf(html)).toEqual([
      "delta",
      "alpha",
      "bravo",
      "charlie",
      "echo",
    ])
  })

  it("labels the sort choices clearly and marks the active choice", async () => {
    const newest = await render(ShowcaseGrid())
    const mostVisited = await render(ShowcaseGrid({ sort: "visits" }))

    expect(newest).toContain("Sort by")
    expect(newest).toContain("Newest")
    expect(newest).toContain("Most visited")
    expect(newest).toMatch(/<a aria-current="page"[^>]*href="\/showcase"/)
    expect(mostVisited).toMatch(
      /<a aria-current="page"[^>]*href="\/showcase\?sort=visits"/
    )
  })

  it("keeps the shared preview ratio when the bento stacks", async () => {
    const [highlights, grid] = await Promise.all([
      render(ShowcaseHighlights()),
      render(ShowcaseGrid()),
    ])

    // At mobile and tablet widths every card stacks with the same frame as the
    // full grid. The bento's desktop media cells remain rectangular too, while
    // ShowcaseCardImage keeps the returned artwork at its intrinsic ratio.
    expect(highlights).toContain("aspect-[1200/630]")
    expect(grid).toContain("aspect-[1200/630]")
    expect(highlights).not.toContain("lg:aspect-auto")
    expect(highlights).not.toContain("aspect-video")
  })

  it("gives the weekly feature a deliberate bento hierarchy", async () => {
    const html = await render(ShowcaseHighlights())
    const frames = html.match(/aspect-\[1200\/630\]/g)

    expect(frames).toHaveLength(4)
    expect(html).toContain("lg:col-span-3")
    expect(html).toContain("Featured this week")
  })

  it("prompts for the first claim when nothing is registered", async () => {
    getRegisteredSubdomains.mockResolvedValue([])
    getScreenshotManifest.mockResolvedValue(new Map())

    const html = await render(ShowcaseHighlights())

    expect(html).toContain("No sites yet")
    expect(orderOf(html)).toEqual([])
  })

  it("uses OG previews when entries are registered but uncaptured", async () => {
    getScreenshotManifest.mockResolvedValue(new Map())

    const html = await render(ShowcaseHighlights())

    expect(html).toContain("/_tools/og/preview?subdomain=bravo")
    expect(orderOf(html)).toEqual(["bravo", "charlie", "delta", "echo"])
  })

  it("fills all four slots when fewer than four entries are captured", async () => {
    getScreenshotManifest.mockResolvedValue(captures("alpha", "bravo"))

    const html = await render(ShowcaseHighlights())

    expect(orderOf(html)).toEqual(["bravo", "charlie", "delta", "echo"])
  })

  it("passes a stored capture through to the card that shows it", async () => {
    // One of the four this week features, so the card has somewhere to put it.
    getScreenshotManifest.mockResolvedValue(captures("delta"))

    const html = await render(ShowcaseHighlights())

    expect(html).toContain(
      "https://cdn.is-pinoy.dev/showcase/delta/preview-v1.jpeg"
    )
  })
})

describe("sites that do not load", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Newest of all and captured, so only the hidden list can keep it out.
    getRegisteredSubdomains.mockResolvedValue([
      entry("offline", "six"),
      ...REGISTRY,
    ])
    getScreenshotManifest.mockResolvedValue(
      captures("offline", ...REGISTRY.map((e) => e.subdomain))
    )
    getCapturedSubdomains.mockResolvedValue(new Set())
    getShowcaseVisits.mockResolvedValue(new Map())
  })

  it("are left out of the grid and its count", async () => {
    const html = await render(ShowcaseGrid())

    expect(orderOf(html)).toEqual(REGISTRY.map((e) => e.subdomain))
    expect(html).toMatch(/5(<!-- -->)? SITE/)
  })

  it("are never featured on the landing page", async () => {
    vi.useFakeTimers()
    const featured = new Set<string>()
    for (let week = 0; week < 6; week++) {
      vi.setSystemTime(new Date(WEEK_ONE.getTime() + week * 7 * 86_400_000))
      const html = await render(ShowcaseHighlights())
      orderOf(html).forEach((name) => featured.add(name))
    }
    vi.useRealTimers()

    expect(featured.size).toBeGreaterThan(0)
    expect(featured).not.toContain("offline")
  })
})

describe("owner avatars", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getRegisteredSubdomains.mockResolvedValue(REGISTRY)
    getScreenshotManifest.mockResolvedValue(
      captures(...REGISTRY.map((e) => e.subdomain))
    )
    getCapturedSubdomains.mockResolvedValue(null)
    getShowcaseVisits.mockResolvedValue(null)
  })

  /** Every `<img>` on a surface, as raw tag text. */
  function imagesOf(html: string): string[] {
    return [...html.matchAll(/<img[^>]*>/g)].map((match) => match[0])
  }

  function avatarsOf(html: string): string[] {
    return imagesOf(html).filter((tag) =>
      tag.includes("avatars.githubusercontent.com")
    )
  }

  it("keeps every avatar off the initial request queue", async () => {
    const html = await render(ShowcaseGrid())
    const avatars = avatarsOf(html)

    expect(avatars).toHaveLength(REGISTRY.length)
    for (const avatar of avatars) {
      expect(avatar).toContain('loading="lazy"')
      expect(avatar).toContain('decoding="async"')
    }
  })

  it("states the source's real dimensions so the box is never guessed at", async () => {
    const avatars = avatarsOf(await render(ShowcaseGrid()))

    for (const avatar of avatars) {
      expect(avatar).toContain('width="32"')
      expect(avatar).toContain('height="32"')
    }
  })

  it("hides avatars from assistive technology — the handle beside them is the label", async () => {
    const avatars = avatarsOf(await render(ShowcaseGrid()))

    for (const avatar of avatars) {
      expect(avatar).toContain('aria-hidden="true"')
      expect(avatar).toContain('alt=""')
    }
  })

  it("escapes the owner handle it builds the avatar URL from", async () => {
    getRegisteredSubdomains.mockResolvedValue([entry("alpha", "a b/c")])
    getScreenshotManifest.mockResolvedValue(captures("alpha"))

    const [avatar] = avatarsOf(await render(ShowcaseGrid()))

    expect(avatar).toContain("a%20b%2Fc?size=32")
  })

  it("lazy-loads the highlight previews, which sit far down the landing page", async () => {
    const previews = imagesOf(await render(ShowcaseHighlights())).filter(
      (tag) => tag.includes('alt="Preview of')
    )

    expect(previews.length).toBeGreaterThan(0)
    for (const preview of previews) {
      expect(preview).toContain('loading="lazy"')
    }
  })

  it("lazy-loads the highlight avatars too", async () => {
    const avatars = avatarsOf(await render(ShowcaseHighlights()))

    expect(avatars.length).toBeGreaterThan(0)
    for (const avatar of avatars) {
      expect(avatar).toContain('loading="lazy"')
    }
  })
})
