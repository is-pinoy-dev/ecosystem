# @is-pinoy-dev/registry

## 0.6.1

### Patch Changes

- Updated dependencies [6708627]
  - @is-pinoy-dev/validate@1.3.2
  - @is-pinoy-dev/schemas@1.6.2

## 0.6.0

### Minor Changes

- 3b60e61: Warn about records in the zone that no domain file accounts for.

  Deleting a subdomain's JSON file is the intuitive way to retire it, and it does
  nothing at all. `desired` is built by enumerating the files that exist, so a
  deleted file is _absent_ rather than destroyed, and the DELETE branch only ever
  fires for a domain still present with `"destroy": true`. The record stays live
  and resolving, and sync reports "No changes needed. All domains are in sync."
  over it.

  The sync run for the commit that deleted `example.is-pinoy.dev`'s file loaded
  45 domains, fetched 66 records, and emitted zero actions — no DELETE, and a
  "in sync" summary over a name the registry had just been told to stop serving.
  Whether a record is still there at that point is exactly what nobody can tell
  from the output, which is the problem: that record turned out to have been
  removed by some other route, but the run said the same thing either way.

  `diff` now names those records instead of passing over them in silence. It does
  not delete them — a record with no file behind it is genuinely ambiguous, and
  guessing wrong takes a live site down — so the warning points at the fix
  (restore the file with `"destroy": true`). The check is deliberately narrow so
  it stays worth reading: only `<label>.<zone>` names, never the apex or deeper
  records, never a reserved label where the platform's own hand-made records live
  (`portfolio`, `status`, `www`, ...), never an underscore-prefixed service name,
  and never under `--only`, where `desired` is a subset by construction.

### Patch Changes

- Updated dependencies [1c414ba]
  - @is-pinoy-dev/validate@1.3.1
  - @is-pinoy-dev/schemas@1.6.1

## 0.5.0

### Minor Changes

- cd7be16: Fail a sync that failed.

  `sync` and `syncWorkerRoutes` applied every action with `Promise.allSettled`,
  logged rejections as `FAILED:`, and returned normally. The CLI then printed
  "Sync complete." and exited 0 regardless, so a run in which every call was
  rejected was indistinguishable from a clean one — in CI, a green check over a
  broken zone.

  This is worst for hosted portfolios, because the two halves fail apart. DNS
  records are written first and Workers routes second, so a token scoped for DNS
  but not for Workers Routes writes every record and creates no route. The name
  then resolves and Cloudflare proxies it to an origin holding no certificate for
  it, and the portfolio serves **HTTP 525** from that moment on — with a green
  sync behind it.

  Both functions now return the number of actions that failed. Every action is
  still attempted, so one rejection cannot strand the rest. `registry sync` exits
  1 when any failed, and when the failures are routes it names the consequence
  and the permission to check.

### Patch Changes

- cd7be16: Say something when a sync strands a hosted portfolio.

  `diffWorkerRoutes` returns no actions when `PORTFOLIO_WORKER` is unset, so a
  sync run from an environment predating the feature is a no-op rather than a
  teardown. That is only harmless when there is nothing to reconcile: a hosted
  portfolio's CNAME points at the renderer, whose host holds a certificate for
  its own name only, and the Workers route is what rewrites the request onto it.
  Without the route Cloudflare connects to that origin under the portfolio's own
  hostname, the TLS handshake fails, and the address serves HTTP 525 — with
  nothing in the sync output to say why.

  The skip stays a skip, but a sync that leaves hosted portfolios without routes
  now names them and says what they will serve until the routes exist.

- Updated dependencies [89c4ad3]
  - @is-pinoy-dev/validate@1.3.0

## 0.4.0

### Minor Changes

- 242ff77: Tie hosted portfolios to their owner's GitHub identity.
  - `owner.id` (GitHub's numeric account ID) is a new optional field on the
    domain schema. Unlike a login it can't be renamed or re-registered by
    somebody else, so ownership matched on it survives a GitHub rename.
  - `validateDomain` now rejects a record that carries a `portfolio` block whose
    subdomain isn't its owner's GitHub username. A hosted portfolio renders
    `owner.github`'s profile, so a mismatch means the address advertises one
    person and the page shows another's. Subdomains without a `portfolio` block
    are unaffected and stay free to be named anything.
  - `validateDomains` reports a warning when one owner holds more than one
    hosted portfolio or more than one custom subdomain, counting by numeric ID
    where records carry it. Warnings rather than errors: the whole directory is
    checked on every run, so a hard failure would red unrelated pull requests.

### Patch Changes

- Updated dependencies [242ff77]
  - @is-pinoy-dev/schemas@1.6.0
  - @is-pinoy-dev/validate@1.2.0

## 0.3.1

### Patch Changes

- Updated dependencies [41fb09a]
  - @is-pinoy-dev/schemas@1.5.1
  - @is-pinoy-dev/validate@1.1.1

## 0.3.0

### Minor Changes

- ca63d4c: Reconcile Cloudflare Workers routes for hosted portfolios during sync.

  A claimed portfolio's DNS record was never enough to reach the renderer: it runs
  on Vercel, which routes on `Host` and 404s any hostname not registered on the
  project. Registering them isn't available on the current plans — a wildcard
  domain requires Vercel's nameservers, and per-hostname registration is capped at
  50 per project — so a Cloudflare Worker fronts them instead, and it needs one
  route per claimed subdomain.

  `sync` now diffs those routes alongside the DNS records: a route is created when
  a domain gains a `portfolio` block and removed when it loses one or is
  destroyed. Only routes bound to the configured script are considered, so the
  zone's existing `_tools` and status routes are never touched, and a scoped
  (`--only`) run won't delete routes for subdomains outside its scope.

  Set `PORTFOLIO_WORKER` to the deployed script name to enable this; unset, route
  reconciliation is skipped entirely, so an environment that predates this feature
  is a no-op rather than a teardown. The Cloudflare token needs the
  _Workers Routes: Edit_ scope.

### Patch Changes

- Updated dependencies [ca63d4c]
- Updated dependencies [ca63d4c]
  - @is-pinoy-dev/schemas@1.5.0
  - @is-pinoy-dev/validate@1.1.0

## 0.2.1

### Patch Changes

- bef4a89: Add the optional `portfolio` block to the domain schema.

  A subdomain that opts into a hosted portfolio points its CNAME at our own
  renderer and carries `portfolio: { template, theme?, sections? }` telling the
  renderer which design to use. `template` is required when the block is present;
  `sections` is an optional allow-list of profile-README heading slugs and also
  sets their render order.

  The block is inert to the registry and sync engine — to the differ it is just
  another CNAME — so this is additive and backward-compatible for every existing
  subdomain file. `schema/v1/subdomain.schema.json` is regenerated to match, which
  is what unblocks the domains repo: until this ships, files carrying a
  `portfolio` block validate only because Zod silently strips unknown keys, while
  anything checking against the published JSON Schema rejects them
  (`additionalProperties: false`).

- Updated dependencies [bef4a89]
  - @is-pinoy-dev/schemas@1.4.0
  - @is-pinoy-dev/validate@1.0.4

## 0.2.0

### Minor Changes

- ea3966d: Make Vercel verification TXT deletion scope-aware and add a re-add gate.

  `diff` now accepts a `scoped` option. When the desired domains are a subset
  (e.g. from `--only <changed files>`), orphaned `vc-domain-verify` TXT deletion
  is restricted to subdomains present in that subset. Previously a scoped
  diff/dry-run reported phantom `DELETE`s for every other subdomain's still-valid
  challenge — deletes the full-registry sync never performs. The `diff` and `sync`
  CLI commands pass `scoped` automatically whenever `--only` is used.

  `registry vercel-cleanup` gains `--only <files...>` (mirroring `sync`/`diff`)
  and `--check`. Check mode probes the scoped domains and exits non-zero if any
  still declares a verification TXT for a domain already attached and verified on
  Vercel — a re-add of a single-use challenge the cleanup already removed. It is
  read-only and never writes, even with `--write`. Domains not yet verified probe
  unhealthy and are allowed, so genuine new registrations still pass.

## 0.1.0

### Minor Changes

- 077adc1: Add `registry vercel-cleanup` command and Vercel verification TXT lifecycle handling.

  Vercel's `vc-domain-verify` TXT challenge is single-use: once a domain is
  attached and verified, the record is dead weight. The new command scans the
  registry for domains carrying a verification TXT, probes each `https://<fqdn>`
  to confirm it is served by Vercel's edge without an `x-vercel-error` header
  (the observable signature of a verified, working domain), and with `--write`
  removes the now-unneeded TXT entries from the domain JSON files. `--json`
  emits a machine-readable report for CI.

  `diff` now also deletes orphaned `vc-domain-verify` TXT records at the
  `_vercel` challenge names once no active domain file declares them, so a
  cleanup PR propagates to Cloudflare through the normal sync. Deletion is
  tightly scoped: only values whose embedded target is a strict subdomain of
  the zone — the org's own apex verification and unrelated TXT records are
  never touched.

## 0.0.13

### Patch Changes

- b69735b: Restrict `txtRecord.provider` to `vercel` only.

  The `netlify`, `github`, and `cloudflare` values added in the previous release
  never mapped to a real DNS verification flow: Netlify and Cloudflare Pages do
  not verify subdomains with a DNS TXT challenge, and GitHub Pages uses a
  challenge name that embeds the user's GitHub username
  (`_github-pages-challenge-<username>`), which cannot be derived from a provider
  enum. Accepting these values created records no provider ever queries while
  telling users verification was set up.

  The `provider` field remains required on verification TXT records so the intent
  stays explicit in the JSON file. Regenerated `schema/v1/subdomain.schema.json`.

- Updated dependencies [b69735b]
  - @is-pinoy-dev/schemas@1.3.0
  - @is-pinoy-dev/validate@1.0.3

## 0.0.12

### Patch Changes

- 8f79768: Expand supported TXT providers, fix provider TXT record naming, and scope diffs to changed files.
  - `txtRecord.provider` now accepts `vercel`, `netlify`, `github`, and `cloudflare` (previously only `vercel`). Exported as `SUPPORTED_PROVIDERS`. Regenerated `schema/v1/subdomain.schema.json`.
  - Fixed `diff` so provider verification TXT records resolve to `_<provider>.<subdomain>.is-pinoy.dev` instead of `_<provider>.is-pinoy.dev`. The subdomain was being dropped, so every provider TXT collapsed to the same name — this produced phantom `CREATE`/`UPDATE` actions in `sync --dry-run` that did not correspond to the subdomain being registered, and caused records from different subdomains to collide.
  - Added a `--only <files...>` option to `registry diff` and `registry sync` that restricts the operation to the given changed domain files (matched by basename). The `registry-validate` CI action now uses it to scope the PR dry-run strictly to the subdomain files the PR changed, so drift on unrelated subdomains no longer surfaces as phantom changes.

- Updated dependencies [8f79768]
  - @is-pinoy-dev/schemas@1.2.0
  - @is-pinoy-dev/validate@1.0.2

## 0.0.11

### Patch Changes

- Updated dependencies [0a3c2aa]
  - @is-pinoy-dev/schemas@1.1.0
  - @is-pinoy-dev/validate@1.0.1

## 0.0.10

### Patch Changes

- Updated dependencies [19b93e4]
  - @is-pinoy-dev/validate@1.0.0
  - @is-pinoy-dev/schemas@1.0.0

## 0.0.9

### Patch Changes

- 7dc7edb: Fix TXT record FQDN to include subdomain: `_vercel.{subdomain}.is-pinoy.dev` instead of `_vercel.is-pinoy.dev`. Previously synced records at the wrong FQDN will need to be manually removed from Cloudflare.

  The `registry-validate` CI action now also runs a sync dry-run after validation passes, posting the expected changes as a PR comment. Pass `cloudflare-api-token` and `cloudflare-zone-id` inputs to enable it.

## 0.0.8

### Patch Changes

- 5caa3a1: Fix false UPDATE actions caused by CNAME content format differences

  Cloudflare can return CNAME targets with a trailing dot or different
  casing (e.g. `jun.vercel.app.` instead of `jun.vercel.app`), causing
  the diff to miss the exact-content match and fall through to the
  type-match branch — producing an UPDATE on every sync even when nothing
  in the local JSON changed.

  Content is now normalized on both sides before comparison: CNAME values
  are stripped of trailing dots and lowercased, and TXT values are
  quote-wrapped. This prevents spurious UPDATE actions for domains whose
  records have not actually changed.

## 0.0.7

### Patch Changes

- Updated dependencies [e858dd0]
  - @is-pinoy-dev/validate@0.3.4

## 0.0.6

### Patch Changes

- Updated dependencies [da68b45]
  - @is-pinoy-dev/schemas@0.3.1
  - @is-pinoy-dev/validate@0.3.3

## 0.0.5

### Patch Changes

- Updated dependencies [6b4ce03]
  - @is-pinoy-dev/validate@0.3.2

## 0.0.4

### Patch Changes

- Updated dependencies [beedf81]
  - @is-pinoy-dev/validate@0.3.1

## 0.0.3

### Patch Changes

- Updated dependencies [bdefedc]
  - @is-pinoy-dev/validate@0.3.0
  - @is-pinoy-dev/schemas@0.3.0

## 0.0.2

### Patch Changes

- Updated dependencies [8985e5a]
  - @is-pinoy-dev/validate@0.2.0
  - @is-pinoy-dev/schemas@0.2.0

## 0.0.1

### Patch Changes

- Updated dependencies [51d2007]
  - @is-pinoy-dev/validate@0.1.0
  - @is-pinoy-dev/schemas@0.1.0
