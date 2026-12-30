import type { MetadataRoute } from 'next'
import { getLastModified } from '@/lib/last-modified'
import { source } from '@/lib/source'

const base = 'https://docs.is-pinoy.dev'

// Built once with the site: the dates come from git, which only the build has.
export const dynamic = 'force-static'

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const pages = source.getPages()
  const lastModified = await getLastModified(pages.map((page) => page.path))

  return pages.map((page) => ({
    url: `${base}${page.url}`,
    lastModified: lastModified.get(page.path),
    changeFrequency: 'weekly',
    priority: page.slugs.length === 0 ? 1 : 0.8,
  }))
}
