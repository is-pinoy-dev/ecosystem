import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { cacheLife } from "next/cache"
import { ImageResponse } from "next/og"
import sharp from "sharp"
import { getRegisteredSubdomains } from "@/lib/subdomains"

export const alt = "is-pinoy.dev — The home of Filipino developers."
export const size = { width: 1200, height: 630 }
export const contentType = "image/jpeg"

const accent = "#175CD3"

function formatCount(count: number | null): string {
  if (count === null) return "—"

  const roundedCount = count < 10 ? count : Math.floor(count / 10) * 10
  return `${roundedCount.toLocaleString("en")}+`
}

export default async function OgImage() {
  const subdomains = await getRegisteredSubdomains()
  const jpeg = await drawImage(formatCount(subdomains.length || null))

  return new Response(jpeg, { headers: { "Content-Type": contentType } })
}

/** Cached per label, so the image is only drawn again when the count moves. */
async function drawImage(countLabel: string): Promise<Uint8Array<ArrayBuffer>> {
  "use cache"
  cacheLife("max")

  const [backgroundData, geistSemiBold] = await Promise.all([
    readFile(
      join(process.cwd(), "public", "og-landing-background.jpg"),
      "base64"
    ),
    readFile(join(process.cwd(), "assets", "fonts", "Geist-SemiBold.ttf")),
  ])

  const png = new ImageResponse(
    <div
      style={{
        position: "relative",
        display: "flex",
        width: "100%",
        height: "100%",
        overflow: "hidden",
        backgroundColor: "#F4F6F8",
      }}
    >
      {/* ImageResponse renders this background directly; next/image is not supported here. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`data:image/jpeg;base64,${backgroundData}`}
        alt=""
        width={size.width}
        height={size.height}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          objectFit: "cover",
        }}
      />
      <div
        style={{
          position: "absolute",
          top: 190,
          left: 47,
          display: "flex",
          color: accent,
          fontFamily: "Geist Sans",
          fontSize: 64,
          fontWeight: 600,
          letterSpacing: "-0.04em",
          lineHeight: 1,
        }}
      >
        {countLabel}
      </div>
    </div>,
    {
      ...size,
      fonts: [
        {
          name: "Geist Sans",
          data: geistSemiBold,
          style: "normal",
          weight: 600,
        },
      ],
    }
  )

  // ImageResponse only writes PNG, which is a poor fit for this photographic
  // background: 649 KB, over the 600 KB some chat apps allow for a preview.
  const jpeg = await sharp(await png.arrayBuffer())
    .jpeg({ quality: 88, chromaSubsampling: "4:4:4" })
    .toBuffer()

  return new Uint8Array(jpeg)
}
