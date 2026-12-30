import type { Side } from "@/lib/relief/flag"

export type CommunityProfile = {
  /** The claimed name, without the domain. */
  id: string
  subdomain: string
  github: string
  avatarUrl: string
  profileUrl: string
}

export interface NetworkLocation {
  label: string
  lon: number
  lat: number
  /** How the camera leans on arrival, in radians. */
  lean: { yaw: number; pitch: number }
  /** Which side of its pole the flag flies on: the one with more open sea. */
  flag: Side
}

/**
 * Where the hero map stops on its way through the country. The places are
 * illustrative: they do not say where the developer being shown lives.
 */
export const NETWORK_LOCATIONS: readonly NetworkLocation[] = [
  {
    label: "North Luzon",
    lon: 120.75,
    lat: 16.6,
    lean: { yaw: 0.05, pitch: -0.03 },
    flag: "right",
  },
  {
    label: "Metro Manila",
    lon: 121.05,
    lat: 14.6,
    lean: { yaw: -0.05, pitch: -0.05 },
    flag: "left",
  },
  {
    label: "Central Visayas",
    lon: 123.85,
    lat: 10.35,
    lean: { yaw: 0.04, pitch: 0 },
    flag: "right",
  },
  {
    label: "Western Mindanao",
    lon: 122.3,
    lat: 7.35,
    lean: { yaw: -0.06, pitch: -0.04 },
    flag: "left",
  },
]
