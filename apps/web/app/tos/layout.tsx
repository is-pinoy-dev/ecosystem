import type { Metadata } from "next"
import { DocLayout } from "@/components/doc-layout"
import { sharedOpenGraph } from "@/lib/metadata"

export const metadata: Metadata = {
  title: "Terms of Service",
  description:
    "The rules for claiming and using free is-pinoy.dev subdomains responsibly.",
  alternates: { canonical: "/tos" },
  openGraph: {
    ...sharedOpenGraph,
    url: "/tos",
    title: "Terms of Service | is-pinoy.dev",
    description:
      "Review the community rules for claiming and using free is-pinoy.dev subdomains responsibly.",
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
    title: "Terms of Service | is-pinoy.dev",
    description:
      "Review the community rules for claiming and using free is-pinoy.dev subdomains responsibly.",
    images: ["/opengraph-image"],
  },
}

// This page is static MDX and declares no rendering mode of its own: the root
// layout's shared header is the only thing here that reads the request, and it
// declares `force-dynamic` for every route beneath it.
export default function TosLayout({ children }: { children: React.ReactNode }) {
  return (
    <DocLayout title="Terms of Service" effectiveDate="August 20, 2026">
      {children}
    </DocLayout>
  )
}
