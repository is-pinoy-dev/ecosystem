---
"dashboard": minor
---

Refresh the registry read model by pulling, on a schedule.

The dashboard's domain list is a D1 projection of the `is-pinoy-dev/domains`
repo, and the only thing that refreshed it was a snapshot the domains sync
workflow was supposed to POST. That POST was never implemented — it existed
only as an example in this README — so the table held whatever it was last
told. The fallback to reading the repo over the GitHub API never engaged,
because it triggers on a database that is missing or refusing, and this one
was reachable and merely stale. The result was a list that showed a subdomain
deleted in August and missed every one registered since, with nothing
anywhere reporting a problem.

Pushing was the wrong shape for it. A refresh that only happens when somebody
remembers to send one fails silently and indefinitely; a refresh the dashboard
performs itself can at worst be an hour late. So `/api/registry/refresh` now
reads the registry from GitHub and reconciles the table against it — a full
upsert-and-delete, so a missed or replayed refresh converges and a rebuild of
an empty table is just a refresh. `vercel.json` runs it hourly, as a Vercel schedule rather than a legacy cron
job.

Reading git says what every record should be and nothing about whether
Cloudflare agrees, so a refresh never writes `sync_status`, `last_error` or
`last_synced_at`. `last_synced_at` is the one that would mislead: it is the
age of the zone, and a pull that stamped it would quietly turn it into the age
of the projection. A sync run reports its own outcome by POSTing that endpoint
with `{"syncStatus", "syncedAt", "error"}` and no record data at all — the
outcome is run-level because `registry sync` reports how many changes failed,
not which domains they belonged to. That ping only buys immediacy, so it is
not allowed to fail the workflow.

Registration dates come from the commits that touched each record file, looked
up only for records the table does not already hold: nothing in a steady
state, and a rebuild that dates each record from its own history instead of
stamping the registry with the moment it was rebuilt. The lookup does not
follow renames — a record copied from a neighbour's file resolves back through
that neighbour, which is how `--follow` once dated `bosquejun.json` from
`mee.json` and reported a date from before the subdomain existed.

`POST /api/registry/events`, which nothing ever called, is removed.
