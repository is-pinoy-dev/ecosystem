import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { PORTFOLIO_DESIGNER_TEMPLATES } from "@is-pinoy-dev/schemas"

import type { PortfolioData } from "../lib/portfolio-data"
import { renderTemplate } from "../templates"

const DATA: PortfolioData = {
  profile: {
    login: "juandelacruz",
    name: "Juan dela Cruz",
    avatar: "https://avatars.githubusercontent.com/u/1",
    bio: "Builds things.",
    location: "Manila",
    company: null,
    twitter: null,
    links: [{ label: "GitHub", href: "https://github.com/juandelacruz" }],
  },
  readmeHtml: "<p>Hello</p>",
  repos: [
    {
      name: "bahay",
      description: "A house",
      url: "https://github.com/juandelacruz/bahay",
      language: "TypeScript",
      stars: 3,
    },
  ],
  stats: { followers: 10, publicRepos: 1 },
}

/** The site's name standing on its own, not as part of the owner's address. */
const CREDIT = /(?<![\w./-])is-pinoy\.dev/g

describe("the is-pinoy.dev credit in designer templates", () => {
  it.each(PORTFOLIO_DESIGNER_TEMPLATES)(
    "is always a link in %s, never plain text",
    (template) => {
      const html = renderToStaticMarkup(renderTemplate(template, { data: DATA }))
      const linked = html.match(
        /<a href="https:\/\/is-pinoy\.dev"[^>]*>is-pinoy\.dev<\/a>/g
      )
      const visible = html.replace(/<[^>]+>/g, " ").match(CREDIT)

      expect(linked?.length ?? 0).toBe(visible?.length ?? 0)
      // Phosphor is a bare terminal session and has never carried the credit.
      expect(linked?.length ?? 0).toBe(template === "phosphor" ? 0 : 1)
    }
  )
})
