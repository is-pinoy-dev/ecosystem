import type { Metadata } from "next"
import { DocLayout } from "@/components/doc-layout"
import { sharedOpenGraph } from "@/lib/metadata"

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "How is-pinoy.dev handles data for subdomain claims, validation, abuse reports, and community operations.",
  alternates: { canonical: "/privacy" },
  openGraph: {
    ...sharedOpenGraph,
    url: "/privacy",
    title: "Privacy Policy | is-pinoy.dev",
    description:
      "Read how the community-run is-pinoy.dev service handles data for subdomain claims and operations.",
    images: [
      {
        url: "/opengraph-image",
        width: 1200,
        height: 630,
        alt: "is-pinoy.dev — Free subdomains for Filipino developers.",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Privacy Policy | is-pinoy.dev",
    description:
      "Read how the community-run is-pinoy.dev service handles data for subdomain claims and operations.",
    images: ["/opengraph-image"],
  },
}
// This page is static MDX and declares no rendering mode of its own: the root
// layout's shared header is the only thing here that reads the request, and it
// declares `force-dynamic` for every route beneath it.
export default function PrivacyLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <DocLayout title="Privacy Policy" effectiveDate="August 20, 2026">
      {children}
    </DocLayout>
  )
}
