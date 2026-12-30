/**
 * Claimed names whose site does not load, last checked 30 December 2026.
 *
 * The showcase, the homepage map and "Recently claimed" skip these so visitors
 * are not sent to an error page. The names stay registered to their owners and
 * still count as claimed. Remove a line once that site loads again.
 */
const HIDDEN_SITES: ReadonlySet<string> = new Set([
  "aldrsze",
  "derf",
  "earlclydebanezsoftwareeng",
  "jgsantillan",
  "jkagullo",
  "nicootchengco",
  "ramisys",
  "sanya",
  "shernille-licud",
  "stimmie",
])

export function isHiddenSite(subdomain: string): boolean {
  return HIDDEN_SITES.has(subdomain)
}
