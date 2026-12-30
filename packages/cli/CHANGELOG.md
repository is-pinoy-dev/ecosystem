# @is-pinoy-dev/cli

## 0.10.1

### Patch Changes

- 6708627: Add a description, keywords, homepage, repository and issue tracker to each package, so its npm page says what it does and links back to the project.

## 0.10.0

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

- 1c414ba: Update runtime dependencies to patched releases: `zod` to 4.6.6 or later (GHSA-mrhx-c7xc-m3w5) and `figlet` to 1.11.3 (GHSA-62ch-8vmq-8xm7). The generated JSON Schema carries zod's rewritten email pattern, which accepts the same addresses as before.

## 0.9.0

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

## 0.8.0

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

## 0.7.1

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

## 0.7.0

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

## 0.6.0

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

## 0.5.1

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

## 0.5.0

### Minor Changes

- 8f79768: Expand supported TXT providers, fix provider TXT record naming, and scope diffs to changed files.
  - `txtRecord.provider` now accepts `vercel`, `netlify`, `github`, and `cloudflare` (previously only `vercel`). Exported as `SUPPORTED_PROVIDERS`. Regenerated `schema/v1/subdomain.schema.json`.
  - Fixed `diff` so provider verification TXT records resolve to `_<provider>.<subdomain>.is-pinoy.dev` instead of `_<provider>.is-pinoy.dev`. The subdomain was being dropped, so every provider TXT collapsed to the same name — this produced phantom `CREATE`/`UPDATE` actions in `sync --dry-run` that did not correspond to the subdomain being registered, and caused records from different subdomains to collide.
  - Added a `--only <files...>` option to `registry diff` and `registry sync` that restricts the operation to the given changed domain files (matched by basename). The `registry-validate` CI action now uses it to scope the PR dry-run strictly to the subdomain files the PR changed, so drift on unrelated subdomains no longer surfaces as phantom changes.

## 0.4.9

### Patch Changes

- f7caa44: Pin figlet to 1.11.0. figlet 1.11.1 ships a broken CommonJS build (`fileURLToPath(undefined)` throws on require), which crashed the CLI on startup for any fresh install.

## 0.4.8

### Patch Changes

- c21b96e: Show `(proxied)` in dry-run and diff output when a record has Cloudflare proxy enabled

## 0.4.7

### Patch Changes

- 1e1f6a3: Fix TXT record FQDN to use `_${provider}.${domain}` instead of `_${provider}.${subdomain}.${domain}`

## 0.4.6

### Patch Changes

- 7dc7edb: Fix TXT record FQDN to include subdomain: `_vercel.{subdomain}.is-pinoy.dev` instead of `_vercel.is-pinoy.dev`. Previously synced records at the wrong FQDN will need to be manually removed from Cloudflare.

  The `registry-validate` CI action now also runs a sync dry-run after validation passes, posting the expected changes as a PR comment. Pass `cloudflare-api-token` and `cloudflare-zone-id` inputs to enable it.

## 0.4.5

### Patch Changes

- ecdd7f2: Switch publish target from GitHub Packages to npmjs (public)

## 0.4.4

### Patch Changes

- e858dd0: Security hardening: symlink protection, error sanitization, and credential safety
  - Reject symlinks in the domains directory loader and validate CLI before reading files, preventing symlink-based access to files outside the intended directory
  - Add a 64 KB file size cap before JSON.parse in both the loader and validate CLI to prevent memory exhaustion from oversized inputs
  - Sanitize Cloudflare API error messages so only the human-readable message is surfaced instead of the full raw API response
  - Warn when --api-key CLI flag is used since the token value is visible to all users via process listings (ps aux)
  - Add HTTP security headers to the web app (X-Content-Type-Options, X-Frame-Options, X-XSS-Protection, Referrer-Policy, Permissions-Policy)
  - Write ~/.npmrc with chmod 600 in CI to restrict token file permissions to the current user only

## 0.4.3

### Patch Changes

- da68b45: Fix duplicate record error (81058) and improve DNS sync efficiency
  - Fix error 81058 "An identical record already exists" caused by the diff algorithm matching actual records by fqdn+type only, which produced spurious UPDATE/CREATE actions when a domain had multiple records of the same type
  - Fix silent record truncation on zones with more than 100 records by requesting per_page=5000 from the Cloudflare API
  - Parallelize sync execution with Promise.allSettled so all CREATE/UPDATE/DELETE actions fire concurrently instead of sequentially; a single failure no longer blocks the rest
  - Replace O(n×m) find() loops in diff with O(n+m) Map-based lookups
  - Detect proxied and TTL changes on records whose content is unchanged and generate UPDATE actions for them
  - Add optional proxied and ttl fields to CloudflareRecord schema to support the above comparison

## 0.4.2

### Patch Changes

- 6b4ce03: Fix version reading in CLI banner — replaced static `../package.json` import with runtime `require()` for consistency with the validate package fix.

## 0.4.1

### Patch Changes

- beedf81: Fix version reading in CLI banner — replaced static `../package.json` import with runtime `require()` for consistency with the validate package fix.

## 0.4.0

### Minor Changes

- bdefedc: Initial release of the is-pinoy.dev tooling — a free subdomain registry for Filipino developers.
  - `@is-pinoy-dev/cli` — CLI to validate and sync is-pinoy.dev subdomains to Cloudflare
  - `@is-pinoy-dev/validate` — public validator for is-pinoy.dev domain files
  - `@is-pinoy-dev/schemas` — Zod schemas and TypeScript types for is-pinoy.dev domain files

## 0.3.0

### Minor Changes

- 8985e5a: Initial release of the is-pinoy.dev tooling — a free subdomain registry for Filipino developers.
  - `@is-pinoy-dev/cli` — CLI to validate and sync is-pinoy.dev subdomains to Cloudflare
  - `@is-pinoy-dev/validate` — public validator for is-pinoy.dev domain files
  - `@is-pinoy-dev/schemas` — Zod schemas and TypeScript types for is-pinoy.dev domain files

## 0.2.0

### Minor Changes

- 51d2007: Initial release of the is-pinoy.dev tooling — a free subdomain registry for Filipino developers.
  - `@is-pinoy-dev/cli` — CLI to validate and sync is-pinoy.dev subdomains to Cloudflare
  - `@is-pinoy-dev/validate` — public validator for is-pinoy.dev domain files
  - `@is-pinoy-dev/schemas` — Zod schemas and TypeScript types for is-pinoy.dev domain files

## 0.1.0

### Minor Changes

- 5e4b1eb: Initial release of `@is-pinoy-dev/cli` — validate and sync is-pinoy.dev subdomains to Cloudflare.
