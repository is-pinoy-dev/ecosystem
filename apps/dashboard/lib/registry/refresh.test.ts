import { describe, expect, it, vi } from "vitest"

import type { ReconcileStatement } from "@/lib/db/reconcile"
import type { SubdomainRow } from "@/lib/db/schema"

import type { RecordDates, RegistryRecordFile } from "./github"
import { buildIncoming, refreshReadModel, type RefreshDeps } from "./refresh"

const NOW = new Date("2026-12-30T09:00:00.000Z")

function record(
  overrides: Partial<RegistryRecordFile> = {}
): RegistryRecordFile {
  return {
    subdomain: "juan",
    owner: { github: "juandelacruz" },
    records: { CNAME: { value: "juandelacruz.github.io" } },
    features: null,
    ...overrides,
  }
}

function existingRow(overrides: Partial<SubdomainRow> = {}): SubdomainRow {
  return {
    name: "juan",
    ownerGithub: "juandelacruz",
    ownerId: null,
    ownerEmail: null,
    records: { CNAME: { value: "juandelacruz.github.io" } },
    features: null,
    featuresOverride: null,
    portfolioOverride: null,
    syncStatus: "synced",
    lastError: null,
    lastSyncedAt: new Date("2026-12-17T03:33:49.000Z"),
    createdAt: new Date("2026-08-09T12:53:49.000Z"),
    updatedAt: new Date("2026-08-09T12:53:49.000Z"),
    screenshotStatus: "ready",
    screenshotKey: null,
    screenshotUrl: null,
    screenshotCapturedAt: null,
    screenshotRequestedAt: null,
    screenshotFailureReason: null,
    screenshotRetryCount: 0,
    screenshotVersion: 1,
    ...overrides,
  }
}

interface Harness {
  deps: RefreshDeps
  applied: ReconcileStatement[]
  datedNames: string[][]
}

function harness(
  existing: SubdomainRow[],
  records: RegistryRecordFile[],
  dates: Map<string, RecordDates> = new Map()
): Harness {
  const applied: ReconcileStatement[] = []
  const datedNames: string[][] = []
  return {
    applied,
    datedNames,
    deps: {
      loadExisting: async () => existing,
      loadRecords: async () => records,
      loadDates: async (names) => {
        datedNames.push([...names])
        return dates
      },
      applyStatements: async (statements) => {
        applied.push(...statements)
      },
      now: () => NOW,
    },
  }
}

describe("buildIncoming", () => {
  it("carries no status when no sync reported one", () => {
    const [incoming] = buildIncoming([record()], new Map())
    expect(incoming?.status).toBeUndefined()
    expect(incoming?.records).toEqual({
      CNAME: { value: "juandelacruz.github.io" },
    })
  })

  it("applies a run's outcome to every record it found", () => {
    const incoming = buildIncoming(
      [record(), record({ subdomain: "maria" })],
      new Map(),
      { status: "failed", error: "token lacks DNS:Edit" }
    )
    expect(incoming.map((d) => d.status)).toEqual(["failed", "failed"])
    expect(incoming.map((d) => d.error)).toEqual([
      "token lacks DNS:Edit",
      "token lacks DNS:Edit",
    ])
  })

  it("attaches the dates it was given and omits the ones it wasn't", () => {
    const dates = new Map<string, RecordDates>([
      [
        "juan",
        { createdAt: "2026-07-13T04:10:00Z", updatedAt: "2026-08-09T12:53:49Z" },
      ],
    ])
    const incoming = buildIncoming(
      [record(), record({ subdomain: "maria" })],
      dates
    )
    expect(incoming[0]?.createdAt).toBe("2026-07-13T04:10:00Z")
    expect(incoming[1]?.createdAt).toBeUndefined()
  })
})

describe("refreshReadModel", () => {
  it("looks up dates only for records the table does not hold", async () => {
    const { deps, datedNames } = harness(
      [existingRow()],
      [record(), record({ subdomain: "ulap" })]
    )

    await refreshReadModel(deps)
    expect(datedNames).toEqual([["ulap"]])
  })

  it("does not call the date lookup at all in a steady state", async () => {
    const { deps, datedNames } = harness([existingRow()], [record()])

    const result = await refreshReadModel(deps)
    expect(datedNames).toEqual([])
    expect(result.dated).toBe(0)
  })

  it("inserts a new registration with its real registration date", async () => {
    const dates = new Map<string, RecordDates>([
      [
        "ulap",
        { createdAt: "2026-12-17T03:33:49Z", updatedAt: "2026-12-17T03:33:49Z" },
      ],
    ])
    const { deps, applied } = harness(
      [existingRow()],
      [record(), record({ subdomain: "ulap" })],
      dates
    )

    const result = await refreshReadModel(deps)
    expect(result).toMatchObject({ inserted: 1, deleted: 0, total: 2, dated: 1 })
    const insert = applied.find((s) => s.type === "insert")
    expect(insert).toBeDefined()
    if (insert?.type !== "insert") throw new Error("expected an insert")
    expect(insert.values.createdAt).toEqual(new Date("2026-12-17T03:33:49Z"))
    // Nothing has told the dashboard this name is live in the zone yet.
    expect(insert.values.syncStatus).toBeUndefined()
  })

  it("deletes a row whose record file is gone", async () => {
    const { deps, applied } = harness(
      [existingRow(), existingRow({ name: "example" })],
      [record()]
    )

    const result = await refreshReadModel(deps)
    expect(result.deleted).toBe(1)
    const del = applied.find((s) => s.type === "delete")
    if (del?.type !== "delete") throw new Error("expected a delete")
    expect(del.name).toBe("example")
  })

  it("leaves the sync columns alone when no outcome is reported", async () => {
    const { deps, applied } = harness(
      [existingRow({ syncStatus: "failed", lastError: "earlier failure" })],
      [record()]
    )

    await refreshReadModel(deps)
    const update = applied.find((s) => s.type === "update")
    if (update?.type !== "update") throw new Error("expected an update")
    expect(update.set.syncStatus).toBeUndefined()
    expect(update.set.lastSyncedAt).toBeUndefined()
  })

  it("stamps the sync columns from a reported outcome", async () => {
    const syncedAt = new Date("2026-12-30T08:45:00.000Z")
    const { deps, applied } = harness([existingRow()], [record()])

    await refreshReadModel(deps, { status: "synced", syncedAt })
    const update = applied.find((s) => s.type === "update")
    if (update?.type !== "update") throw new Error("expected an update")
    expect(update.set.syncStatus).toBe("synced")
    expect(update.set.lastSyncedAt).toEqual(syncedAt)
  })

  it("applies nothing when the registry already matches", async () => {
    const applied: ReconcileStatement[] = []
    const applyStatements = vi.fn(async (statements: ReconcileStatement[]) => {
      applied.push(...statements)
    })
    const result = await refreshReadModel({
      loadExisting: async () => [],
      loadRecords: async () => [],
      loadDates: async () => new Map(),
      applyStatements,
      now: () => NOW,
    })

    expect(applyStatements).not.toHaveBeenCalled()
    expect(result).toEqual({
      inserted: 0,
      updated: 0,
      deleted: 0,
      total: 0,
      dated: 0,
    })
  })

  it("bounds how many screenshots one refresh can queue", async () => {
    const records = Array.from({ length: 30 }, (_, i) =>
      record({ subdomain: `name${i}` })
    )
    const queued: { portfolioId: string }[] = []
    const { deps } = harness([], records)

    await refreshReadModel(
      { ...deps, enqueueScreenshots: (c) => queued.push(...c) },
      { status: "synced" }
    )

    expect(queued).toHaveLength(25)
  })
})
