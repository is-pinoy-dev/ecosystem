/** Where a flag hangs from the map's marker, which serves as its pole. */

export type Side = "left" | "right"

/** The closest a flag may come to the edge of the page. */
const PAGE_EDGE = 16

/**
 * Flies a flag on the side it prefers, unless the page ends too soon there and
 * the other side has more room. The pole's edges are measured across the page.
 */
export function chooseSide(
  preferred: Side,
  flagWidth: number,
  pole: Record<Side, number>,
  pageWidth: number
): Side {
  const room = {
    left: pole.left - PAGE_EDGE,
    right: pageWidth - PAGE_EDGE - pole.right,
  }
  const other = preferred === "left" ? "right" : "left"
  return room[preferred] < flagWidth && room[other] > room[preferred]
    ? other
    : preferred
}
