import { describe, expect, it, vi, beforeEach, afterEach } from "vitest"

import { fetchRecordDates, fetchRegistryRecords } from "./github"

const ORIGINAL_ENV = { ...process.env }

beforeEach(() => {
  delete process.env.GITHUB_TOKEN
  delete process.env.GH_TOKEN
})

afterEach(() => {
  process.env = { ...ORIGINAL_ENV }
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

interface StubbedCall {
  url: string
  init?: RequestInit
}

function stubFetch(
  handler: (url: string) => { body: unknown; status?: number; link?: string }
): StubbedCall[] {
  const calls: StubbedCall[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input)
      calls.push({ url, init })
      const { body, status = 200, link } = handler(url)
      return new Response(JSON.stringify(body), {
        status,
        headers: link ? { link } : undefined,
      })
    })
  )
  return calls
}

const RECORD = {
  owner: { github: "juandelacruz" },
  records: { CNAME: { value: "juandelacruz.github.io" } },
}

describe("fetchRegistryRecords", () => {
  it("reads every record file named by the listing", async () => {
    stubFetch((url) => {
      if (url.includes("/contents/subdomains")) {
        return {
          body: [
            { name: "juan.json" },
            { name: "maria.json" },
            { name: "README.md" },
          ],
        }
      }
      return { body: RECORD }
    })

    const records = await fetchRegistryRecords("fresh")
    expect(records.map((r) => r.subdomain)).toEqual(["juan", "maria"])
    expect(records[0]?.records).toEqual({
      CNAME: { value: "juandelacruz.github.io" },
    })
    expect(records[0]?.features).toBeNull()
  })

  it("leaves out a record marked for destruction", async () => {
    stubFetch((url) => {
      if (url.includes("/contents/subdomains")) {
        return { body: [{ name: "juan.json" }, { name: "gone.json" }] }
      }
      if (url.includes("gone.json")) {
        return { body: { ...RECORD, destroy: true } }
      }
      return { body: RECORD }
    })

    const records = await fetchRegistryRecords("fresh")
    expect(records.map((r) => r.subdomain)).toEqual(["juan"])
  })

  it("asks for a fresh copy rather than a cached one", async () => {
    const calls = stubFetch((url) =>
      url.includes("/contents/subdomains")
        ? { body: [{ name: "juan.json" }] }
        : { body: RECORD }
    )

    await fetchRegistryRecords("fresh")
    for (const call of calls) {
      expect(call.init).toMatchObject({ cache: "no-store" })
    }
  })

  it("reads through the data cache when asked for a cached copy", async () => {
    const calls = stubFetch((url) =>
      url.includes("/contents/subdomains")
        ? { body: [{ name: "juan.json" }] }
        : { body: RECORD }
    )

    await fetchRegistryRecords("cached")
    for (const call of calls) {
      expect(call.init).toMatchObject({ next: { revalidate: 300 } })
    }
  })

  it("throws when the listing itself fails, rather than reporting none", async () => {
    stubFetch(() => ({ body: { message: "Not Found" }, status: 404 }))
    await expect(fetchRegistryRecords("fresh")).rejects.toThrow(/404/)
  })

  it("skips a record whose own file cannot be read", async () => {
    stubFetch((url) => {
      if (url.includes("/contents/subdomains")) {
        return { body: [{ name: "juan.json" }, { name: "broken.json" }] }
      }
      if (url.includes("broken.json")) return { body: {}, status: 500 }
      return { body: RECORD }
    })

    const records = await fetchRegistryRecords("fresh")
    expect(records.map((r) => r.subdomain)).toEqual(["juan"])
  })
})

describe("fetchRecordDates", () => {
  it("dates a record from its oldest and newest commit", async () => {
    const calls = stubFetch((url) => {
      // Matched on `&page=1` rather than `page=1`, which `per_page=1` also
      // contains — the stub would otherwise answer every page as the first.
      if (url.includes("&page=1")) {
        return {
          body: [{ commit: { committer: { date: "2026-08-09T12:53:49Z" } } }],
          link: '<https://api.github.com/x?per_page=1&page=4>; rel="last"',
        }
      }
      return {
        body: [{ commit: { committer: { date: "2026-07-13T04:10:00Z" } } }],
      }
    })

    const dates = await fetchRecordDates(["juan"])
    expect(dates.get("juan")).toEqual({
      createdAt: "2026-07-13T04:10:00Z",
      updatedAt: "2026-08-09T12:53:49Z",
    })
    // The last page is reached directly, not by walking every page.
    expect(calls).toHaveLength(2)
    expect(calls[1]?.url).toContain("page=4")
  })

  it("uses the one commit for both dates when a record has never changed", async () => {
    const calls = stubFetch(() => ({
      body: [{ commit: { committer: { date: "2026-08-09T12:53:49Z" } } }],
    }))

    const dates = await fetchRecordDates(["juan"])
    expect(dates.get("juan")).toEqual({
      createdAt: "2026-08-09T12:53:49Z",
      updatedAt: "2026-08-09T12:53:49Z",
    })
    expect(calls).toHaveLength(1)
  })

  it("filters by path without following renames", async () => {
    const calls = stubFetch(() => ({
      body: [{ commit: { committer: { date: "2026-08-09T12:53:49Z" } } }],
    }))

    await fetchRecordDates(["bosquejun"])
    // The decisive detail: `git log --follow` resolved a record copied from a
    // neighbour's file back through that neighbour and dated the subdomain
    // before it existed. A path filter alone does not.
    expect(calls[0]?.url).toContain(
      `path=${encodeURIComponent("subdomains/bosquejun.json")}`
    )
    expect(calls[0]?.url).not.toContain("follow")
  })

  it("leaves a record undated rather than failing the refresh", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    stubFetch((url) =>
      url.includes("rate-limited")
        ? { body: { message: "rate limit exceeded" }, status: 403 }
        : { body: [{ commit: { committer: { date: "2026-08-09T12:53:49Z" } } }] }
    )

    const dates = await fetchRecordDates(["juan", "rate-limited"])
    expect(dates.has("juan")).toBe(true)
    expect(dates.has("rate-limited")).toBe(false)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("could not date 1"))
  })

  it("sends the token when one is configured", async () => {
    process.env.GITHUB_TOKEN = "ghp_test"
    const calls = stubFetch(() => ({
      body: [{ commit: { committer: { date: "2026-08-09T12:53:49Z" } } }],
    }))

    await fetchRecordDates(["juan"])
    expect(calls[0]?.init?.headers).toMatchObject({
      Authorization: "Bearer ghp_test",
    })
  })
})
