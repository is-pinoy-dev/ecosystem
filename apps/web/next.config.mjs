import { execSync } from "node:child_process"
import createMDX from "@next/mdx"

const sha = (process.env.VERCEL_GIT_COMMIT_SHA ?? "dev").slice(0, 7)

// Date of the commit this build came from. Baked in at build time so the footer
// reports when the site actually changed instead of whenever the page rendered.
const lastUpdated = (() => {
  try {
    return execSync("git log -1 --format=%cI", { encoding: "utf8" }).trim()
  } catch {
    return new Date().toISOString()
  }
})()

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-XSS-Protection", value: "1; mode=block" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
]

// Where showcase previews are served from; see lib/showcase-preview.ts.
const ogWorker = new URL(
  process.env.NEXT_PUBLIC_OG_WORKER_ORIGIN || "https://is-pinoy.dev"
)

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["@is-pinoy-dev/ui"],
  pageExtensions: ["js", "jsx", "ts", "tsx", "md", "mdx"],
  env: {
    NEXT_PUBLIC_LAST_UPDATED: lastUpdated,
  },
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "github.com", pathname: "/*.png" },
      {
        protocol: ogWorker.protocol.slice(0, -1),
        hostname: ogWorker.hostname,
        port: ogWorker.port,
        pathname: "/_tools/og/preview",
      },
    ],
    // The page container stops at 1180px, and every extra width is another resize
    // per image. Vercel's free plan includes 5,000 a month: 50 previews at the 5
    // widths a card can ask for, renewed every 3 days, is 2,500. The trade is
    // that a changed preview can take 3 days to show.
    deviceSizes: [640, 828, 1200],
    minimumCacheTTL: 60 * 60 * 24 * 3,
  },
  async redirects() {
    return [
      // The badge kit now lives in the docs site.
      {
        source: "/badges",
        destination: "https://docs.is-pinoy.dev/badge-kit",
        permanent: true,
      },
    ]
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [...securityHeaders, { key: "X-Commit-SHA", value: sha }],
      },
    ]
  },
}

const withMDX = createMDX()

export default withMDX(nextConfig)
