# dashboard

The is-pinoy.dev dashboard — sign in with GitHub to see the subdomains and DNS
records registered to your account in the
[is-pinoy-dev/domains](https://github.com/is-pinoy-dev/domains) registry.

## Stack

- Next.js App Router + React Server Components
- [Auth.js v5](https://authjs.dev) (`next-auth@beta`) with the GitHub provider
  and stateless JWT sessions — no database required
- `@is-pinoy-dev/ui` shadcn components with the shared Banig Grid design tokens

## Setup

1. Create a GitHub OAuth app at <https://github.com/settings/developers> with
   the callback URL `http://localhost:3001/api/auth/callback/github`
   (swap the origin in production).
2. Copy `.env.example` to `.env.local` and fill in `AUTH_SECRET`
   (`npx auth secret`), `AUTH_GITHUB_ID`, and `AUTH_GITHUB_SECRET`.
3. Run it:

```bash
pnpm --filter dashboard dev   # http://localhost:3001
```

Ownership is matched by GitHub username: after signing in, the dashboard lists
every registry record whose `owner.github` equals your login.

## Database (optional but recommended)

Git stays the source of truth: the merged JSON in
[is-pinoy-dev/domains](https://github.com/is-pinoy-dev/domains) is authoritative
and CI keeps syncing it to Cloudflare exactly as before. The database is a
**read model** — a projection of the repo plus the outcome of the last sync —
so it can always be rebuilt from the repo and a failed write never affects DNS.

The read model is backed by **Cloudflare D1** (serverless SQLite), reached over
the D1 HTTP API — no Worker required, so it runs the same on Vercel as it does
locally. Without the D1 env vars the dashboard falls back to reading the repo
via the GitHub API (slower, rate-limited, no timestamps or sync status).

### Setup

1. Create the database and note its `database_id`:
   `pnpm dlx wrangler d1 create dashboard-db`
2. Set `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_D1_DATABASE_ID`, and a `D1:Edit`
   `CLOUDFLARE_D1_API_TOKEN` (all three are required for the DB path to activate).
3. Apply the schema: `pnpm --filter dashboard db:migrate`
   (or `db:push` during development).
4. Set `CRON_SECRET` (e.g. `openssl rand -hex 32`) in the dashboard
   deployment — the schedule presents it as a bearer token when it calls the
   refresh endpoint.
   Optionally set `REGISTRY_SYNC_SECRET` there and in the domains repo's
   Actions secrets, which lets the sync workflow report its outcome and
   refresh the list immediately instead of at the next tick.
5. Confirm the credentials work: `pnpm --filter dashboard db:check`.

### Troubleshooting

> `[domains] registry database unavailable, serving from GitHub instead`
> `Error: D1 query failed: Authentication error`

The dashboard is up and correct — git is the source of truth and the listing
fell back to reading the repo — but the read model is not being used, so sync
status, registration dates, showcase screenshots and saved settings are all
missing until it is fixed.

Cloudflare says the same three words, _Authentication error_, for every cause
of a refused request, so start by asking it narrower questions:

```bash
pnpm --filter dashboard db:check
```

It checks the token, then the token's D1 access to `CLOUDFLARE_ACCOUNT_ID`,
then whether `CLOUDFLARE_D1_DATABASE_ID` names a database that account owns,
then a real query — and the first step that fails names the variable to fix.
It reads `.env.local` when run locally; against a deployment, export the same
three variables the deployment sets and run it with those.

The usual causes, in the order they turn up:

- **The token was rotated or revoked** and only some of the places that store
  it were updated. It lives in three: the Vercel project, the
  `Production – is-pinoy-dev-dashboard` GitHub Environment (which
  `.github/workflows/migrate-dashboard-db.yml` reads), and each developer's
  `.env.local`.
- **The token lacks `Account → D1 → Edit`**, or was issued for a different
  Cloudflare account than `CLOUDFLARE_ACCOUNT_ID` names.
- **The stored value has whitespace or quotes around it** — a newline from a
  `cat`-ed file, or the quotes from a `KEY="value"` line pasted into a form.
  The app strips these when reading (`lib/db/env.ts`) and says so in the log,
  but `drizzle-kit` and `wrangler` read the raw value, so fix it at the source.
- **`CLOUDFLARE_ACCOUNT_ID` or `CLOUDFLARE_D1_DATABASE_ID` is wrong.** A
  mistyped identifier comes back as an authentication failure too, rather
  than as a 404. The app warns at startup when either is the wrong shape.

While the credentials are refused, the client stops calling Cloudflare for 30
seconds at a time rather than spending a failed round trip on every render, and
logs the reason once per cool-off instead of once per query. A corrected value
takes effect on its own; no redeploy is needed to clear it.

### Keeping the read model current

The dashboard **pulls**. On a schedule it reads `is-pinoy-dev/domains` over the
GitHub API and reconciles the `subdomains` table against what it finds:

```
GET /api/registry/refresh
Authorization: Bearer $CRON_SECRET
```

The schedule is declared in `vercel.json` under `schedules` — Vercel's current
mechanism, not the legacy `crons` array — and runs hourly. Vercel sends
`CRON_SECRET` as a bearer token on every run, which is what the endpoint
checks. Nothing has to be pushed to the dashboard for its list to be right, which is the whole point of
the arrangement — the previous one refreshed the read model *only* when the
domains workflow posted a snapshot, and that POST had never been implemented,
so the dashboard served a frozen list for weeks with nothing reporting a
problem. A pull that nobody has to remember to trigger cannot fail that way:
the worst a broken tick can do is leave the list an hour stale.

Reconciliation is a full upsert-and-delete against the registry, so a missed
or replayed refresh converges on the same state and a rebuild of an empty
table is just a refresh.

#### What a pull can and cannot know

Reading git tells the dashboard what every record *should* be. It says nothing
about whether Cloudflare agrees, so a refresh leaves `sync_status`,
`last_error` and `last_synced_at` untouched. `last_synced_at` is the one that
would mislead: it is the age of the zone, and a pull that stamped it would
quietly turn it into the age of the projection.

The sync run reports that separately, and only that:

```
POST /api/registry/refresh
Authorization: Bearer $REGISTRY_SYNC_SECRET
Content-Type: application/json

{
  "syncStatus": "synced",          // "synced" | "failed" | "pending"
  "syncedAt": "2026-12-30T09:12:07Z",
  "error": null                    // set when syncStatus is "failed"
}
```

The outcome is run-level because the sync is: `registry sync` applies a batch
of changes and reports how many failed, not which domains they belonged to.
The POST does the same pull as the schedule and then applies that outcome to
the records it found. An empty body is accepted and means a plain refresh.

The domains repo sends this right after its Cloudflare sync, so a new
registration appears within seconds rather than at the next tick. It is an
optimization, not the mechanism — the step does not fail the workflow if the
secret is missing or the endpoint is down, because the schedule is what
guarantees the list is current.

#### Registration dates

`created_at` and `updated_at` come from the commits that touched each record
file, looked up through the commits API — but only for records the table does
not already hold. A steady-state refresh spends nothing on them; a rebuild
still dates every record from its own history rather than stamping the whole
registry with the moment it was rebuilt.

The lookup filters by path and deliberately does **not** follow renames. A
subdomain file is usually created by copying a neighbour's, and git's rename
detection scores that as a rename — which is how `--follow` once dated
`bosquejun.json` from `mee.json` and reported a registration date from before
the subdomain existed. Rows are keyed by subdomain name, so even a real rename
is a new row rather than a continuation.

A record whose dates cannot be read is stored undated rather than failing the
refresh; the records, owners and deletions the projection exists for are worth
more than a cosmetic column. Set `GITHUB_TOKEN` if a rebuild runs into the
unauthenticated 60 req/hr limit.

## Automated showcase screenshots

Screenshot metadata is stored on the existing `subdomains` D1 row. After a
synced registration is inserted, becomes active, or changes target records,
the registry event schedules a bounded enqueue call after the response has
completed. Screenshot generation never runs in the dashboard request.

The dedicated Cloudflare Worker under `tools/screenshots` owns Browser Run,
Queue, D1, and R2 bindings. Configure these server-only Vercel variables:

```text
SCREENSHOT_WORKER_URL=https://screenshots-api.is-pinoy.dev
SCREENSHOT_WORKER_SECRET=<same secret as the Worker binding>
PORTFOLIO_SCREENSHOT_MANUAL_COOLDOWN_HOURS=24
```

Owners can use **Refresh preview** on `/domains`. The action verifies the
Auth.js GitHub login against `ownerGithub`, applies the cooldown, and sends only
the portfolio ID and reason to the Worker. See
[`tools/screenshots/README.md`](../../tools/screenshots/README.md) for
Cloudflare provisioning and deployment.
