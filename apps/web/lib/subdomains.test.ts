import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next/cache", () => ({ cacheLife: () => {} }))
vi.mock("@/lib/hidden-sites", () => ({
  isHiddenSite: (subdomain: string) => subdomain === "bravo",
}))

const { getRegisteredSubdomainProfiles, getRegisteredSubdomains } =
  await import("./subdomains")

const NAMES = ["alpha", "bravo", "charlie", "delta"]

/** Answers the GitHub calls both loaders make for a four-name registry. */
function github(input: string): Response {
  if (input.includes("/contents/subdomains")) {
    return Response.json(
      NAMES.map((name) => ({
        name: `${name}.json`,
        download_url: `https://raw.test/${name}.json`,
      }))
    )
  }
  if (input.includes("/commits?")) {
    return Response.json([
      { commit: { committer: { date: "2026-01-01T00:00:00Z" } } },
    ])
  }
  return Response.json({ owner: { github: "someone" }, records: {} })
}

describe("sites that do not load", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => github(input))
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("give up their place on the map to the next site", async () => {
    const profiles = await getRegisteredSubdomainProfiles(2)

    expect(profiles.map((p) => p.subdomain)).toEqual(["alpha", "charlie"])
  })

  it("stay in the full list, which counts every claimed name", async () => {
    const registered = await getRegisteredSubdomains()

    expect(registered.map((r) => r.subdomain).sort()).toEqual(NAMES)
  })
})
