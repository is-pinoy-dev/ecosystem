import { Suspense } from "react"
import type { Metadata } from "next"
import { Container } from "@is-pinoy-dev/ui/components/container"
import {
  SectionDescription,
  SectionEyebrow,
  SectionHeader,
  SectionTitle,
} from "@is-pinoy-dev/ui/components/section-header"
import {
  ShowcaseGrid,
  ShowcaseGridSkeleton,
  ShowcaseCTA,
} from "@/components/showcase-grid"
import { sharedOpenGraph } from "@/lib/metadata"

export const metadata: Metadata = {
  title: "Filipino Developer Portfolios",
  description:
    "Browse portfolios by Filipino developers, each on a free is-pinoy.dev subdomain. Find ideas for your own site, then add yours.",
  // Also covers the sorted views (`?sort=…`), which list the same sites.
  alternates: { canonical: "/showcase" },
  openGraph: {
    ...sharedOpenGraph,
    url: "/showcase",
    title: "Filipino Developer Portfolios | is-pinoy.dev",
    description:
      "Browse portfolios by Filipino developers, each on a free is-pinoy.dev subdomain. Find ideas for your own site, then add yours.",
    images: [
      {
        url: "/opengraph-image",
        width: 1200,
        height: 630,
        alt: "is-pinoy.dev — The home of Filipino developers.",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Filipino Developer Portfolios | is-pinoy.dev",
    description:
      "Browse portfolios by Filipino developers, each on a free is-pinoy.dev subdomain. Find ideas for your own site, then add yours.",
    images: ["/opengraph-image"],
  },
}

/**
 * Synchronous on purpose. The header's feature flags are resolved once in the
 * root layout, so nothing here sits behind an `await` and the router can commit
 * this route as soon as it asks for it — which is what finally lets the Suspense
 * boundary below do its job instead of being unreachable behind a blocked shell.
 */
export default function ShowcasePage({
  searchParams,
}: {
  searchParams: Promise<{ sort?: string | string[] }>
}) {
  return (
    <main className="min-h-screen">
      <section className="py-16 sm:py-20">
        <Container>
          <SectionHeader className="mb-12">
            <SectionEyebrow>Showcase</SectionEyebrow>
            <SectionTitle asChild>
              <h1>Filipino developer portfolios</h1>
            </SectionTitle>
            <SectionDescription>
              Portfolios by Filipino developers, each on its own free
              is-pinoy.dev subdomain. Browse them for ideas, see how others
              present their work, then claim a name and add yours.
            </SectionDescription>
          </SectionHeader>

          <Suspense fallback={<ShowcaseGridSkeleton />}>
            <SortedShowcaseGrid searchParams={searchParams} />
          </Suspense>

          <ShowcaseCTA />
        </Container>
      </section>
    </main>
  )
}

async function SortedShowcaseGrid({
  searchParams,
}: {
  searchParams: Promise<{ sort?: string | string[] }>
}) {
  const params = await searchParams
  const sort = params.sort === "visits" ? "visits" : "newest"

  return <ShowcaseGrid sort={sort} />
}
