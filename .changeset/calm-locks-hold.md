---
"@is-pinoy-dev/cli": patch
"@is-pinoy-dev/validate": patch
"@is-pinoy-dev/schemas": patch
---

Update runtime dependencies to patched releases: `zod` to 4.6.6 or later (GHSA-mrhx-c7xc-m3w5) and `figlet` to 1.11.3 (GHSA-62ch-8vmq-8xm7). The generated JSON Schema carries zod's rewritten email pattern, which accepts the same addresses as before.
