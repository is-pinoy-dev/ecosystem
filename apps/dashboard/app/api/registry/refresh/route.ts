import { timingSafeEqual } from "node:crypto"
import { after, NextResponse } from "next/server"
import { eq } from "drizzle-orm"
import { z } from "zod"

import { getDb, hasDatabase } from "@/lib/db"
import { subdomains } from "@/lib/db/schema"
import { fetchRecordDates, fetchRegistryRecords } from "@/lib/registry/github"
import { refreshReadModel, type SyncOutcome } from "@/lib/registry/refresh"
import { enqueueScreenshotJobs } from "@/lib/screenshots/client"

// Refreshes the D1 read model from the is-pinoy-dev/domains repo.
//
//   GET  — the scheduled refresh (see vercel.json). Content only: it brings in
//          new registrations, owner and record edits, and removals, and leaves
//          every sync column alone.
//   POST — the same refresh, plus the outcome of a Cloudflare sync run that
//          has just finished. The domains repo pings this so a registration
//          shows up within seconds instead of at the next tick; the schedule,
//          not the ping, is what guarantees the list is current, so a ping
//          that never arrives costs freshness and nothing else.
//
// Reconciliation is a full upsert-and-delete against the registry, so a
// missed or replayed call converges on the same state.

export const dynamic = "force-dynamic"
// Up to one listing call, one raw read per record, and two commit lookups for
// each record the table does not hold yet.
export const maxDuration = 60

const outcomeSchema = z.object({
  syncStatus: z.enum(["synced", "failed", "pending"]),
  syncedAt: z.iso.datetime().optional(),
  error: z.string().nullish(),
})

function matches(presented: string, secret: string | undefined): boolean {
  if (!secret) return false
  const a = Buffer.from(presented)
  const b = Buffer.from(secret)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Either secret opens this endpoint: Vercel Cron presents `CRON_SECRET`, and
 * the domains repo's sync workflow presents `REGISTRY_SYNC_SECRET`. Both are
 * checked every time so neither caller depends on the method it happens to
 * use.
 */
function isAuthorized(request: Request): boolean {
  const presented = (request.headers.get("authorization") ?? "").replace(
    /^Bearer\s+/i,
    ""
  )
  if (!presented) return false
  return (
    matches(presented, process.env.CRON_SECRET) ||
    matches(presented, process.env.REGISTRY_SYNC_SECRET)
  )
}

async function refresh(outcome?: SyncOutcome) {
  const db = getDb()
  return refreshReadModel(
    {
      loadExisting: () => db.select().from(subdomains),
      // Uncached: a refresh that reconciled against a cached listing would
      // write a stale projection and then serve it until the next tick.
      loadRecords: () => fetchRegistryRecords("fresh"),
      loadDates: (names) => fetchRecordDates(names),
      // D1's HTTP API has no interactive transactions, so the statements are
      // applied as one batch. Each is keyed by name and the snapshot is
      // complete, so a partial failure heals on the next refresh.
      applyStatements: async (statements) => {
        const ops = statements.map((stmt) => {
          switch (stmt.type) {
            case "insert":
              return db.insert(subdomains).values(stmt.values)
            case "update":
              return db
                .update(subdomains)
                .set(stmt.set)
                .where(eq(subdomains.name, stmt.name))
            case "delete":
              return db.delete(subdomains).where(eq(subdomains.name, stmt.name))
          }
        })
        await db.batch(ops as [(typeof ops)[number], ...(typeof ops)[number][]])
      },
      enqueueScreenshots: (candidates) => {
        after(async () => {
          try {
            await enqueueScreenshotJobs(candidates)
          } catch (error) {
            console.error(
              JSON.stringify({
                event: "screenshot.job.queue_failed",
                portfolioCount: candidates.length,
                errorName:
                  error instanceof Error ? error.name : "UnknownQueueError",
              })
            )
          }
        })
      },
    },
    outcome
  )
}

function guard(request: Request): NextResponse | null {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  }
  if (!hasDatabase()) {
    return NextResponse.json(
      { error: "database not configured" },
      { status: 503 }
    )
  }
  return null
}

export async function GET(request: Request) {
  const refused = guard(request)
  if (refused) return refused

  const counts = await refresh()
  return NextResponse.json({ ok: true, ...counts })
}

export async function POST(request: Request) {
  const refused = guard(request)
  if (refused) return refused

  // An empty body is a plain refresh — the same thing the schedule does.
  let outcome: SyncOutcome | undefined
  const raw = await request.text()
  if (raw.trim().length > 0) {
    let body: unknown
    try {
      body = JSON.parse(raw)
    } catch {
      return NextResponse.json({ error: "invalid JSON body" }, { status: 400 })
    }
    const parsed = outcomeSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: "invalid payload", issues: parsed.error.issues },
        { status: 400 }
      )
    }
    outcome = {
      status: parsed.data.syncStatus,
      error: parsed.data.error ?? null,
      syncedAt: parsed.data.syncedAt
        ? new Date(parsed.data.syncedAt)
        : new Date(),
    }
  }

  const counts = await refresh(outcome)
  return NextResponse.json({ ok: true, ...counts })
}
