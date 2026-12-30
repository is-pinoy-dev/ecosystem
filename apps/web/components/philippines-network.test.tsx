import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { PhilippinesNetwork } from "./philippines-network"

// What the server sends has to stand on its own: it is all a visitor sees until
// the model loads, and all they ever see where there is no WebGL.

const COAST = { d: "M0 0l9 0l0 9z", viewBox: "0 0 9 9" }
const PROFILE = {
  id: "juan",
  subdomain: "juan.is-pinoy.dev",
  github: "juandelacruz",
  avatarUrl: "https://avatars.githubusercontent.com/juandelacruz?size=160",
  profileUrl: "https://juan.is-pinoy.dev",
}

const render = (profiles: (typeof PROFILE)[]) =>
  renderToStaticMarkup(<PhilippinesNetwork profiles={profiles} coast={COAST} />)

describe("PhilippinesNetwork", () => {
  it("draws the country before any script has run", () => {
    const html = render([PROFILE])
    expect(html).toContain('viewBox="0 0 9 9"')
    expect(html).toContain(COAST.d)
    expect(html).not.toContain("<canvas")
  })

  it("links a developer's flag to their site", () => {
    const html = render([PROFILE])
    expect(html).toContain('href="https://juan.is-pinoy.dev"')
    expect(html).toContain("Visit juan.is-pinoy.dev by juandelacruz")
    expect(html).toContain("@juandelacruz")
  })

  it("keeps a furled flag out of reach of the keyboard", () => {
    expect(render([PROFILE])).toMatch(
      /<div class="[^"]*invisible[^"]*" inert="">/
    )
  })

  it("invites visitors to the community when nobody is registered", () => {
    const html = render([])
    expect(html).toContain('href="/showcase"')
    expect(html).toContain("Explore community")
  })
})
