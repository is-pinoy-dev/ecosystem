/**
 * Tells search engines what this site is and who runs it, so results can show
 * the site's name and logo. Homepage only: it describes the site, not a page.
 */
const SITE_URL = "https://is-pinoy.dev"

const siteGraph = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      name: "is-pinoy.dev",
      url: `${SITE_URL}/`,
      description: "Free subdomains for Filipino developers.",
      publisher: { "@id": `${SITE_URL}/#organization` },
    },
    {
      "@type": "Organization",
      "@id": `${SITE_URL}/#organization`,
      name: "is-pinoy.dev",
      url: `${SITE_URL}/`,
      logo: `${SITE_URL}/web-app-manifest-512x512.png`,
      sameAs: [
        "https://github.com/is-pinoy-dev",
        "https://discord.gg/MVrgEfFExh",
      ],
    },
  ],
}

export function SiteJsonLd() {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(siteGraph) }}
    />
  )
}
