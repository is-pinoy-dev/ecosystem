// Reading the is-pinoy-dev/domains repo over the GitHub API.
//
// Git is the source of truth for every DNS record, so this is the authority
// the D1 read model is projected from. Two callers want it on different
// terms, which is why the caching is a parameter rather than a constant:
//
//  - A page render wants speed and tolerates minutes of staleness, so it
//    reads through Next's data cache.
//  - A refresh of the read model wants the registry as it is right now; a
//    cached listing would write a stale projection and then keep it, which is
//    the failure this whole path exists to prevent.

const DOMAINS_REPO = "is-pinoy-dev/domains"
const REVALIDATE_SECONDS = 300

/** How a read of the registry treats Next's data cache. */
export type RegistryFreshness = "cached" | "fresh"

function fetchOptions(freshness: RegistryFreshness): RequestInit {
  return freshness === "fresh"
    ? { cache: "no-store" }
    : { next: { revalidate: REVALIDATE_SECONDS } }
}

export function githubHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
  }
  // Optional token raises the unauthenticated 60 req/hr rate limit. Works
  // without it for the listing and the raw reads, which are a handful of
  // calls; the date lookups below are the part that can exhaust 60.
  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN
  if (token) headers.Authorization = `Bearer ${token}`
  return headers
}

/** One `subdomains/<name>.json` record, as the repo stores it. */
export interface RegistryRecordFile {
  subdomain: string
  owner: { github: string; id?: number; email?: string }
  records: Record<string, unknown>
  features?: Record<string, unknown> | null
}

interface RawRecordFile {
  owner: { github: string; id?: number; email?: string }
  records: Record<string, unknown>
  features?: Record<string, unknown> | null
  destroy?: boolean
}

async function listRecordNames(
  freshness: RegistryFreshness
): Promise<string[]> {
  const res = await fetch(
    `https://api.github.com/repos/${DOMAINS_REPO}/contents/subdomains`,
    { headers: githubHeaders(), ...fetchOptions(freshness) }
  )
  if (!res.ok) {
    throw new Error(
      `GitHub returned ${res.status} listing subdomains/ in ${DOMAINS_REPO}`
    )
  }
  const files = (await res.json()) as { name: string }[]
  return files
    .filter((f) => f.name.endsWith(".json"))
    .map((f) => f.name.replace(/\.json$/, ""))
}

/**
 * Every registered subdomain in the registry, sorted by name.
 *
 * Records marked `destroy` are left out: the record file is the request to
 * remove a subdomain, and until the sync has run it is still in the repo.
 */
export async function fetchRegistryRecords(
  freshness: RegistryFreshness
): Promise<RegistryRecordFile[]> {
  const names = await listRecordNames(freshness)
  if (names.length === 0) return []

  const results = await Promise.allSettled(
    names.map(async (subdomain): Promise<RegistryRecordFile | null> => {
      const res = await fetch(
        `https://raw.githubusercontent.com/${DOMAINS_REPO}/main/subdomains/${subdomain}.json`,
        fetchOptions(freshness)
      )
      if (!res.ok) return null
      const data = (await res.json()) as RawRecordFile
      if (data.destroy) return null
      return {
        subdomain,
        owner: data.owner,
        records: data.records,
        features: data.features ?? null,
      }
    })
  )

  return results
    .filter(
      (r): r is PromiseFulfilledResult<RegistryRecordFile> =>
        r.status === "fulfilled" && r.value !== null
    )
    .map((r) => r.value)
    .sort((a, b) => a.subdomain.localeCompare(b.subdomain))
}

/** When a record file was first committed and last touched. */
export interface RecordDates {
  createdAt: string
  updatedAt: string
}

interface CommitEntry {
  commit: { committer: { date: string } | null }
}

async function commitPage(
  subdomain: string,
  page: number
): Promise<{ entries: CommitEntry[]; lastPage: number }> {
  const url =
    `https://api.github.com/repos/${DOMAINS_REPO}/commits` +
    `?path=${encodeURIComponent(`subdomains/${subdomain}.json`)}` +
    `&per_page=1&page=${page}`
  const res = await fetch(url, { headers: githubHeaders(), cache: "no-store" })
  if (!res.ok) {
    throw new Error(`GitHub returned ${res.status} for ${subdomain}'s commits`)
  }
  const entries = (await res.json()) as CommitEntry[]
  // With per_page=1 the number of pages is the number of commits, which is
  // how the oldest one is reached without walking the whole history.
  const last = /[?&]page=(\d+)[^>]*>;\s*rel="last"/.exec(
    res.headers.get("link") ?? ""
  )
  return { entries, lastPage: last ? Number(last[1]) : page }
}

/**
 * Date each named record from the commits that touched its file.
 *
 * Deliberately *not* `--follow`-style rename detection: a record file copied
 * from a neighbour's resolves back through that neighbour, which once dated a
 * subdomain hours before it existed. The commits API filters by path without
 * following renames, which is the behaviour we want.
 *
 * Two calls per record, so callers ask only for the records they need — in
 * practice the ones the read model does not hold yet.
 */
export async function fetchRecordDates(
  subdomains: Iterable<string>
): Promise<Map<string, RecordDates>> {
  const dates = new Map<string, RecordDates>()

  const looked = await Promise.allSettled(
    [...subdomains].map(async (subdomain) => {
      const newest = await commitPage(subdomain, 1)
      const updatedAt = newest.entries[0]?.commit.committer?.date
      if (!updatedAt) return
      // One page means one commit: the file was added and never touched again.
      const oldest =
        newest.lastPage === 1
          ? newest
          : await commitPage(subdomain, newest.lastPage)
      const createdAt = oldest.entries[0]?.commit.committer?.date ?? updatedAt
      dates.set(subdomain, { createdAt, updatedAt })
    })
  )

  // A record whose dates could not be read is simply left undated. The
  // alternative — failing the refresh — would hold back the records, owners
  // and deletions the projection is actually for over a cosmetic column.
  const failed = looked.filter((r) => r.status === "rejected").length
  if (failed > 0) {
    console.warn(
      `[registry] could not date ${failed} record(s); they will be stored ` +
        `without a registration date. Set GITHUB_TOKEN if this is the ` +
        `unauthenticated 60 req/hr limit.`
    )
  }

  return dates
}
