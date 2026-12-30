// Refreshing the D1 read model from the registry.
//
// The dashboard pulls: it reads is-pinoy-dev/domains over the GitHub API and
// reconciles the table against what it finds. Nothing has to be pushed to it
// for the list to be current, which is the point — the previous arrangement
// refreshed the read model only when the sync workflow posted a snapshot, so
// a workflow that never posted one left the dashboard serving a frozen list
// with no sign that anything was wrong.
//
// A Cloudflare sync still reports its own outcome, because the pull cannot
// know it: git says what every record should be, not whether the zone agrees.
// That report is optional and run-level, and it is applied to the records the
// pull found rather than carrying any record data of its own.

import type { ReconcileStatement, IncomingDomain } from "@/lib/db/reconcile"
import { reconcile } from "@/lib/db/reconcile"
import type { SubdomainRow, SyncStatus } from "@/lib/db/schema"
import type { RecordDates, RegistryRecordFile } from "@/lib/registry/github"

/** The outcome of one Cloudflare sync run, as that run reports it. */
export interface SyncOutcome {
  status: SyncStatus
  error?: string | null
  syncedAt?: Date
}

export interface RefreshDeps {
  /** The read model as it stands. */
  loadExisting: () => Promise<SubdomainRow[]>
  /** The registry as git has it right now. */
  loadRecords: () => Promise<RegistryRecordFile[]>
  /** First and last commit dates for the named records. */
  loadDates: (
    subdomains: Iterable<string>
  ) => Promise<Map<string, RecordDates>>
  applyStatements: (statements: ReconcileStatement[]) => Promise<void>
  enqueueScreenshots?: (
    candidates: { portfolioId: string; reason: "initial" | "scheduled_refresh" }[]
  ) => void
  now?: () => Date
}

export interface RefreshResult {
  inserted: number
  updated: number
  deleted: number
  total: number
  /** How many records the refresh looked up registration dates for. */
  dated: number
}

/**
 * Turn the registry into the rows the table should hold.
 *
 * Dates are looked up only for records the read model does not already have.
 * A steady-state refresh therefore spends nothing on them, while a rebuild of
 * an empty table still dates every record from its own history instead of
 * stamping the whole registry with the moment it was rebuilt — which is the
 * bug that made a subdomain deleted in August look newly registered.
 */
export function buildIncoming(
  records: RegistryRecordFile[],
  dates: Map<string, RecordDates>,
  outcome?: SyncOutcome
): IncomingDomain[] {
  return records.map((record) => {
    const recordDates = dates.get(record.subdomain)
    return {
      subdomain: record.subdomain,
      owner: record.owner,
      records: record.records,
      features: record.features ?? null,
      // Left undefined by a refresh that carries no sync report, which tells
      // `reconcile` to leave the sync columns as they are.
      ...(outcome && { status: outcome.status, error: outcome.error ?? null }),
      ...(recordDates && {
        createdAt: recordDates.createdAt,
        updatedAt: recordDates.updatedAt,
      }),
    }
  })
}

export async function refreshReadModel(
  deps: RefreshDeps,
  outcome?: SyncOutcome
): Promise<RefreshResult> {
  const now = deps.now ?? (() => new Date())
  const [existing, records] = await Promise.all([
    deps.loadExisting(),
    deps.loadRecords(),
  ])

  const known = new Set(existing.map((row) => row.name))
  const undated = records
    .map((record) => record.subdomain)
    .filter((subdomain) => !known.has(subdomain))
  const dates = undated.length > 0 ? await deps.loadDates(undated) : new Map()

  const incoming = buildIncoming(records, dates, outcome)
  const { statements, counts, screenshotCandidates } = reconcile(
    existing,
    incoming,
    outcome?.syncedAt ?? now()
  )

  if (statements.length > 0) await deps.applyStatements(statements)

  // Capture is never part of the refresh's own response path.
  if (deps.enqueueScreenshots && screenshotCandidates.length > 0) {
    deps.enqueueScreenshots(screenshotCandidates.slice(0, 25))
  }

  return { ...counts, dated: dates.size }
}
