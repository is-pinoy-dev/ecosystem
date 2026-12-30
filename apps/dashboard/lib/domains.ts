// Registry data for the dashboard.
//
// Primary source is the local database — a read model of the
// is-pinoy-dev/domains repo, refreshed by `POST /api/registry/refresh` on a
// schedule. When the Cloudflare D1 env vars are not configured the dashboard
// falls back to reading the repo via the GitHub API (same source the public
// website reads): one listing call plus one raw-content fetch per file,
// cached via Next's `revalidate`.

import { asc } from "drizzle-orm"

import { getDb, hasDatabase } from "@/lib/db"
import { subdomains, type SyncStatus } from "@/lib/db/schema"
import type { ScreenshotStatus } from "@/lib/db/schema"
import { fetchRegistryRecords } from "@/lib/registry/github"

export interface RegistrySubdomain {
  subdomain: string
  owner: { github: string; id?: number; email?: string }
  records: Record<string, unknown>
  features?: Record<string, unknown> | null
  /** Only available when reading from the database. */
  syncStatus?: SyncStatus
  lastError?: string | null
  lastSyncedAt?: Date | null
  createdAt?: Date | null
  updatedAt?: Date | null
  screenshotStatus?: ScreenshotStatus
  screenshotKey?: string | null
  screenshotUrl?: string | null
  screenshotCapturedAt?: Date | null
  screenshotRequestedAt?: Date | null
  screenshotFailureReason?: string | null
  screenshotRetryCount?: number
  screenshotVersion?: number
}

async function getSubdomainsFromDb(): Promise<RegistrySubdomain[]> {
  const rows = await getDb()
    .select()
    .from(subdomains)
    .orderBy(asc(subdomains.name))

  return rows.map((row) => ({
    subdomain: row.name,
    owner: {
      github: row.ownerGithub,
      id: row.ownerId ?? undefined,
      email: row.ownerEmail ?? undefined,
    },
    records: row.records,
    // The dashboard's own override wins when one has been saved; otherwise
    // this falls back to the value the sync workflow last mirrored from git.
    features: row.featuresOverride ?? row.features,
    syncStatus: row.syncStatus,
    lastError: row.lastError,
    lastSyncedAt: row.lastSyncedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    screenshotStatus: row.screenshotStatus,
    screenshotKey: row.screenshotKey,
    screenshotUrl: row.screenshotUrl,
    screenshotCapturedAt: row.screenshotCapturedAt,
    screenshotRequestedAt: row.screenshotRequestedAt,
    screenshotFailureReason: row.screenshotFailureReason,
    screenshotRetryCount: row.screenshotRetryCount,
    screenshotVersion: row.screenshotVersion,
  }))
}

/** Every registered (non-destroyed) subdomain in the registry, sorted by name. */
export async function getRegistrySubdomains(): Promise<RegistrySubdomain[]> {
  if (hasDatabase()) {
    try {
      return await getSubdomainsFromDb()
    } catch (error) {
      // A misconfigured database used to be worse than an absent one. With no
      // credentials the listing quietly served from GitHub; with wrong ones —
      // a token lacking `Account -> D1 -> Edit`, or one carrying a newline
      // picked up from a paste — the query threw and took the whole page with
      // it. The fallback exists precisely because git is the source of truth
      // and D1 only a read model, so there is no reason a broken read model
      // should be fatal when a missing one is not.
      //
      // Logged rather than swallowed: the page recovers, but silently serving
      // the slower path forever is its own failure.
      console.error(
        "[domains] registry database unavailable, serving from GitHub instead",
        error
      )
    }
  }

  return getSubdomainsFromGitHub()
}

/**
 * The registry as the public website reads it: one listing call plus one raw
 * fetch per record. Slower and missing the sync metadata D1 carries, but it
 * depends on nothing but the repo being public.
 */
async function getSubdomainsFromGitHub(): Promise<RegistrySubdomain[]> {
  try {
    const records = await fetchRegistryRecords("cached")
    return records.map((record) => ({
      subdomain: record.subdomain,
      owner: record.owner,
      records: record.records,
      features: record.features ?? null,
    }))
  } catch (error) {
    // The last resort has failed too. An empty list renders as "no domains"
    // rather than an error page, which is the same thing this path did when
    // the listing call came back non-OK.
    console.error("[domains] could not read the registry from GitHub", error)
    return []
  }
}

/** The signed-in developer, as ownership is matched against a record. */
export interface OwnerIdentity {
  login: string
  /** Numeric GitHub account ID, when the session carries one. */
  githubId?: number
}

/**
 * Does this record belong to this person?
 *
 * The numeric ID decides it whenever both sides have one: logins are
 * renameable, and a freed login can be registered by somebody else, so
 * matching on the login alone both loses records after a rename and — worse —
 * hands them to whoever picks the name up next.
 *
 * The login remains the fallback for the records written before `owner.id`
 * existed. A record that carries an ID that isn't ours is never ours, even if
 * the logins agree: that is precisely the freed-login case.
 */
export function isOwnedBy(
  domain: RegistrySubdomain,
  owner: OwnerIdentity
): boolean {
  if (domain.owner.id !== undefined && owner.githubId !== undefined) {
    return domain.owner.id === owner.githubId
  }
  return domain.owner.github.toLowerCase() === owner.login.toLowerCase()
}

/** Registry snapshot scoped to one GitHub account. */
export async function getSubdomainsForOwner(owner: OwnerIdentity): Promise<{
  owned: RegistrySubdomain[]
  registryTotal: number
}> {
  const all = await getRegistrySubdomains()
  return {
    owned: all.filter((d) => isOwnedBy(d, owner)),
    registryTotal: all.length,
  }
}

/** Flatten a record's DNS entry types for display, e.g. ["A", "CNAME"]. */
export function recordTypes(records: Record<string, unknown>): string[] {
  return Object.keys(records).map((k) => k.toUpperCase())
}
