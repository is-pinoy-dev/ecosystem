import { describe, expect, it } from "vitest"

import {
  reconcile,
  type IncomingDomain,
  type ReconcileStatement,
} from "./reconcile"
import type { SubdomainRow } from "./schema"

const SYNCED_AT = new Date("2026-07-19T10:00:00.000Z")

function existingRow(overrides: Partial<SubdomainRow> = {}): SubdomainRow {
  return {
    name: "juan",
    ownerGithub: "juandelacruz",
    ownerId: null,
    ownerEmail: null,
    records: { CNAME: "juandelacruz.github.io" },
    features: null,
    featuresOverride: null,
    portfolioOverride: null,
    syncStatus: "synced",
    lastError: null,
    lastSyncedAt: new Date("2026-07-01T00:00:00.000Z"),
    createdAt: new Date("2025-11-02T08:15:00.000Z"),
    updatedAt: new Date("2026-03-19T14:02:00.000Z"),
    screenshotStatus: "ready",
    screenshotKey: "showcase/juan/preview-v1.jpeg",
    screenshotUrl:
      "https://screenshots.is-pinoy.dev/showcase/juan/preview-v1.jpeg",
    screenshotCapturedAt: new Date("2026-07-01T00:00:00.000Z"),
    screenshotRequestedAt: new Date("2026-07-01T00:00:00.000Z"),
    screenshotFailureReason: null,
    screenshotRetryCount: 0,
    screenshotVersion: 1,
    ...overrides,
  }
}

function incoming(overrides: Partial<IncomingDomain> = {}): IncomingDomain {
  return {
    subdomain: "juan",
    owner: { github: "juandelacruz" },
    records: { CNAME: "juandelacruz.github.io" },
    status: "synced",
    ...overrides,
  }
}

type OfType<T extends ReconcileStatement["type"]> = Extract<
  ReconcileStatement,
  { type: T }
>

function assertType<T extends ReconcileStatement["type"]>(
  stmt: ReconcileStatement | undefined,
  type: T
): OfType<T> {
  if (!stmt || stmt.type !== type) {
    throw new Error(`expected ${type} statement, got ${stmt?.type ?? "none"}`)
  }
  return stmt as OfType<T>
}

describe("reconcile", () => {
  it("inserts a brand-new domain and applies sync fields", () => {
    const { statements, counts, screenshotCandidates } = reconcile(
      [],
      [incoming()],
      SYNCED_AT
    )

    expect(counts).toEqual({ inserted: 1, updated: 0, deleted: 0, total: 1 })
    expect(statements).toHaveLength(1)

    const stmt = assertType(statements[0], "insert")
    expect(stmt.values.name).toBe("juan")
    expect(stmt.values.ownerGithub).toBe("juandelacruz")
    expect(stmt.values.ownerEmail).toBeNull()
    expect(stmt.values.records).toEqual({ CNAME: "juandelacruz.github.io" })
    expect(stmt.values.syncStatus).toBe("synced")
    expect(stmt.values.lastError).toBeNull()
    expect(stmt.values.lastSyncedAt).toBe(SYNCED_AT)
    // No git dates supplied → leave createdAt/updatedAt to the column defaults.
    expect(stmt.values.createdAt).toBeUndefined()
    expect(stmt.values.updatedAt).toBeUndefined()
    expect(stmt.values.screenshotStatus).toBe("pending")
    expect(stmt.values.screenshotRequestedAt).toBe(SYNCED_AT)
    expect(screenshotCandidates).toEqual([
      { portfolioId: "juan", reason: "initial" },
    ])
  })

  it("uses git-derived dates on insert when provided", () => {
    const { statements } = reconcile(
      [],
      [
        incoming({
          createdAt: "2025-01-01T00:00:00.000Z",
          updatedAt: "2025-06-01T00:00:00.000Z",
        }),
      ],
      SYNCED_AT
    )
    const stmt = assertType(statements[0], "insert")
    expect(stmt.values.createdAt).toEqual(new Date("2025-01-01T00:00:00.000Z"))
    expect(stmt.values.updatedAt).toEqual(new Date("2025-06-01T00:00:00.000Z"))
  })

  it("records a failure status with its error message", () => {
    const { statements } = reconcile(
      [],
      [incoming({ status: "failed", error: "boom" })],
      SYNCED_AT
    )
    const stmt = assertType(statements[0], "insert")
    expect(stmt.values.syncStatus).toBe("failed")
    expect(stmt.values.lastError).toBe("boom")
  })

  it("falls back to a generic error when a failure omits the message", () => {
    const { statements } = reconcile(
      [],
      [incoming({ status: "failed" })],
      SYNCED_AT
    )
    const stmt = assertType(statements[0], "insert")
    expect(stmt.values.lastError).toBe("unknown error")
  })

  it("refreshes sync fields but does not bump updatedAt on an unchanged resync", () => {
    const { statements, counts } = reconcile(
      [existingRow()],
      [incoming()],
      SYNCED_AT
    )

    expect(counts).toEqual({ inserted: 0, updated: 0, deleted: 0, total: 1 })
    const stmt = assertType(statements[0], "update")
    expect(stmt.name).toBe("juan")
    expect(stmt.set.syncStatus).toBe("synced")
    expect(stmt.set.lastSyncedAt).toBe(SYNCED_AT)
    expect(stmt.set.updatedAt).toBeUndefined()
    expect(stmt.set.records).toBeUndefined()
  })

  it("bumps updatedAt and content when the record actually changes", () => {
    const { statements, counts, screenshotCandidates } = reconcile(
      [existingRow()],
      [incoming({ records: { CNAME: "new-target.github.io" } })],
      SYNCED_AT
    )

    expect(counts).toEqual({ inserted: 0, updated: 1, deleted: 0, total: 1 })
    const stmt = assertType(statements[0], "update")
    expect(stmt.set.records).toEqual({ CNAME: "new-target.github.io" })
    expect(stmt.set.updatedAt).toBe(SYNCED_AT)
    expect(stmt.set.screenshotStatus).toBe("pending")
    expect(stmt.set.screenshotRequestedAt).toBe(SYNCED_AT)
    expect(screenshotCandidates).toEqual([
      { portfolioId: "juan", reason: "scheduled_refresh" },
    ])
  })

  it("queues an initial screenshot when a domain becomes active", () => {
    const { screenshotCandidates } = reconcile(
      [existingRow({ syncStatus: "pending" })],
      [incoming({ status: "synced" })],
      SYNCED_AT
    )

    expect(screenshotCandidates).toEqual([
      { portfolioId: "juan", reason: "initial" },
    ])
  })

  it("corrects a drifted createdAt from git dates without counting as an update", () => {
    const { statements, counts } = reconcile(
      [existingRow({ createdAt: new Date("2026-07-18T00:00:00.000Z") })],
      [incoming({ createdAt: "2025-11-02T08:15:00.000Z" })],
      SYNCED_AT
    )

    expect(counts.updated).toBe(0)
    const stmt = assertType(statements[0], "update")
    expect(stmt.set.createdAt).toEqual(new Date("2025-11-02T08:15:00.000Z"))
  })

  it("deletes rows that are absent from the incoming snapshot", () => {
    const { statements, counts } = reconcile(
      [existingRow(), existingRow({ name: "maria" })],
      [incoming()],
      SYNCED_AT
    )

    expect(counts).toEqual({ inserted: 0, updated: 0, deleted: 1, total: 1 })
    const del = assertType(
      statements.find((s) => s.type === "delete"),
      "delete"
    )
    expect(del.name).toBe("maria")
  })
})

// A content-only refresh: the dashboard pulled the registry from git, so it
// knows every record but nothing about the state of the Cloudflare zone.
function contentOnly(overrides: Partial<IncomingDomain> = {}): IncomingDomain {
  return incoming({ status: undefined, ...overrides })
}

describe("reconcile — a refresh that carries no sync outcome", () => {
  it("leaves an existing row's sync columns alone", () => {
    const { statements, counts } = reconcile(
      [existingRow({ lastSyncedAt: new Date("2026-07-01T00:00:00.000Z") })],
      [contentOnly()],
      SYNCED_AT
    )

    expect(counts).toEqual({ inserted: 0, updated: 0, deleted: 0, total: 1 })
    const stmt = assertType(statements[0], "update")
    expect(stmt.set.syncStatus).toBeUndefined()
    expect(stmt.set.lastError).toBeUndefined()
    // The decisive one: `lastSyncedAt` is the age of the zone, not the age of
    // this projection, so a pull must not touch it.
    expect(stmt.set.lastSyncedAt).toBeUndefined()
  })

  it("keeps a failed row failed, with its error intact", () => {
    const { statements } = reconcile(
      [existingRow({ syncStatus: "failed", lastError: "token lacks DNS:Edit" })],
      [contentOnly()],
      SYNCED_AT
    )

    const stmt = assertType(statements[0], "update")
    expect(stmt.set.syncStatus).toBeUndefined()
    expect(stmt.set.lastError).toBeUndefined()
  })

  it("inserts a new domain without claiming it is synced", () => {
    const { statements, counts, screenshotCandidates } = reconcile(
      [],
      [contentOnly()],
      SYNCED_AT
    )

    expect(counts.inserted).toBe(1)
    const stmt = assertType(statements[0], "insert")
    expect(stmt.values.records).toEqual({ CNAME: "juandelacruz.github.io" })
    // Omitted entirely rather than set: the column defaults to `pending`, and
    // the next sync that reports on the domain is what marks it live.
    expect(stmt.values.syncStatus).toBeUndefined()
    expect(stmt.values.lastSyncedAt).toBeUndefined()
    expect(stmt.values.screenshotStatus).toBeUndefined()
    expect(screenshotCandidates).toEqual([])
  })

  it("still queues a refresh when a live domain's records change", () => {
    const { statements, screenshotCandidates } = reconcile(
      [existingRow({ syncStatus: "synced" })],
      [contentOnly({ records: { CNAME: "new-target.github.io" } })],
      SYNCED_AT
    )

    const stmt = assertType(statements[0], "update")
    expect(stmt.set.records).toEqual({ CNAME: "new-target.github.io" })
    expect(stmt.set.syncStatus).toBeUndefined()
    expect(screenshotCandidates).toEqual([
      { portfolioId: "juan", reason: "scheduled_refresh" },
    ])
  })

  it("queues nothing when a domain that is not live changes", () => {
    const { screenshotCandidates } = reconcile(
      [existingRow({ syncStatus: "pending", screenshotStatus: "pending" })],
      [contentOnly({ records: { CNAME: "new-target.github.io" } })],
      SYNCED_AT
    )

    expect(screenshotCandidates).toEqual([])
  })

  it("deletes a removed domain just the same", () => {
    const { statements, counts } = reconcile(
      [existingRow(), existingRow({ name: "maria" })],
      [contentOnly()],
      SYNCED_AT
    )

    expect(counts.deleted).toBe(1)
    const del = assertType(
      statements.find((s) => s.type === "delete"),
      "delete"
    )
    expect(del.name).toBe("maria")
  })

  it("marks a row live once a sync does report on it", () => {
    const { statements, screenshotCandidates } = reconcile(
      [existingRow({ syncStatus: "pending" })],
      [incoming({ status: "synced" })],
      SYNCED_AT
    )

    const stmt = assertType(statements[0], "update")
    expect(stmt.set.syncStatus).toBe("synced")
    expect(stmt.set.lastSyncedAt).toBe(SYNCED_AT)
    expect(screenshotCandidates).toEqual([
      { portfolioId: "juan", reason: "initial" },
    ])
  })
})
