"use client"

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react"
import { ArrowUpRight } from "lucide-react"
import { cn } from "@is-pinoy-dev/ui/lib/utils"
import {
  NETWORK_LOCATIONS,
  type CommunityProfile,
} from "@/lib/community-profiles"
import { chooseSide, type Side } from "@/lib/relief/flag"
import { toScene } from "@/lib/relief/geometry"
import { readPalette } from "@/lib/relief/palette"
import type { ReliefScene } from "@/lib/relief/scene"
import type { CoastPath } from "@/lib/relief/coast-path"

/** How long a flag flies, and how long it takes to close. */
const FLAG_HOLD = 4600
const FLAG_EXIT = 260

/** How far the pole pokes out above its flag. */
const POLE_CAP = 6
/** Overlapping the pole by a hair leaves no gap as the two move together. */
const SEAM = 1

const AREA_COUNT = NETWORK_LOCATIONS.length

const RELIEF_PLACES = NETWORK_LOCATIONS.map(({ lon, lat, lean }) => ({
  ...toScene(lon, lat),
  ...lean,
}))

function greatestCommonDivisor(a: number, b: number): number {
  return b === 0 ? a : greatestCommonDivisor(b, a % b)
}

/**
 * The camera sweep and the profile rotation each advance by one per step, so
 * the pairing repeats only once both wrap together. Over a full cycle every
 * profile is featured the same number of times — nobody is skipped and nobody
 * hogs the card — while the camera keeps its steady area-by-area sweep.
 */
function countSequenceSteps(profileCount: number): number {
  if (profileCount === 0) return AREA_COUNT
  return (
    (AREA_COUNT * profileCount) /
    greatestCommonDivisor(AREA_COUNT, profileCount)
  )
}

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)"

function useReducedMotion() {
  return useSyncExternalStore(
    (onChange) => {
      const media = window.matchMedia(REDUCED_MOTION)
      media.addEventListener("change", onChange)
      return () => media.removeEventListener("change", onChange)
    },
    () => window.matchMedia(REDUCED_MOTION).matches,
    () => false
  )
}

/** The country in the scene's opening position: flat, ruled, seen from above. */
function FlatMap({ coast, hidden }: { coast: CoastPath; hidden: boolean }) {
  const id = useId()
  return (
    <svg
      viewBox={coast.viewBox}
      className={cn(
        "absolute inset-0 size-full overflow-visible text-foreground",
        hidden && "invisible transition-[visibility] delay-300"
      )}
      aria-hidden="true"
    >
      <defs>
        <path id={`${id}-coast`} d={coast.d} />
        <pattern
          id={`${id}-lines`}
          width="12"
          height="12"
          patternUnits="userSpaceOnUse"
        >
          <path
            d="M0 6h12"
            className="stroke-current stroke-[2.2] @min-[400px]:stroke-[1.4] dark:stroke-[5.8] dark:@min-[400px]:stroke-[3.9]"
          />
        </pattern>
      </defs>
      <use href={`#${id}-coast`} className="fill-card" />
      <use
        href={`#${id}-coast`}
        fill={`url(#${id}-lines)`}
        className="stroke-current stroke-1 [vector-effect:non-scaling-stroke]"
      />
    </svg>
  )
}

/** A flag's cloth: the portrait against the pole, the name flying out from it. */
function Flag({
  side,
  portrait,
  children,
  ...link
}: {
  side: Side
  portrait?: ReactNode
  children: ReactNode
} & React.ComponentProps<"a">) {
  return (
    <a
      {...link}
      className={cn(
        "group flex border border-foreground/45 bg-card text-card-foreground no-underline transition-colors duration-150 outline-none hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid",
        side === "left" && "flex-row-reverse text-right"
      )}
    >
      {portrait}
      <span className="flex min-w-0 flex-1 flex-col justify-center px-2 font-mono @min-[400px]:px-3">
        {children}
      </span>
    </a>
  )
}

function DeveloperFlag({
  profile,
  side,
}: {
  profile: CommunityProfile
  side: Side
}) {
  return (
    <Flag
      side={side}
      href={profile.profileUrl}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Visit ${profile.subdomain} by ${profile.github}`}
      title={profile.subdomain}
      portrait={
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={profile.avatarUrl}
          alt=""
          width="72"
          height="72"
          className="size-12 shrink-0 bg-secondary object-cover @min-[400px]:size-[72px]"
        />
      }
    >
      <strong className="truncate text-[13px] leading-[18px] font-semibold @min-[400px]:text-[15px] @min-[400px]:leading-5">
        {profile.id}
      </strong>
      <span className="text-xs leading-4 text-muted-foreground @min-[400px]:text-[13px] @min-[400px]:leading-[18px]">
        .is-pinoy.dev
        <ArrowUpRight
          className="ml-1 hidden size-3.5 text-accent transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 @min-[400px]:inline"
          aria-hidden="true"
        />
      </span>
      <span className="mt-1 hidden truncate text-xs leading-4 text-muted-foreground @min-[400px]:block">
        @{profile.github}
      </span>
    </Flag>
  )
}

function CommunityFlag({ side }: { side: Side }) {
  return (
    <Flag side={side} href="/showcase">
      <span className="py-2 font-sans @min-[400px]:py-3.5">
        <strong className="block text-sm leading-5 font-semibold">
          Explore community
        </strong>
        <span className="block text-xs leading-4 text-muted-foreground">
          Meet Filipino developers
        </span>
      </span>
    </Flag>
  )
}

export function PhilippinesNetwork({
  profiles,
  coast,
}: {
  profiles: CommunityProfile[]
  /** The country in outline: what shows before the model, or instead of it. */
  coast: CoastPath
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const flagRef = useRef<HTMLDivElement>(null)
  const sceneRef = useRef<ReliefScene | null>(null)
  const preferredSide = useRef<Side>("right")

  const [step, setStep] = useState(0)
  const [view, setView] = useState<"outline" | "relief" | "flat">("outline")
  const [flag, setFlag] = useState<"furled" | "flying" | "closing">("furled")
  const [side, setSide] = useState<Side>("right")
  const [isVisible, setIsVisible] = useState(true)
  const [isInteracting, setIsInteracting] = useState(false)
  const reduceMotion = useReducedMotion()

  const sequenceSteps = useMemo(
    () => countSequenceSteps(profiles.length),
    [profiles.length]
  )

  // The whole rotation is derived from `step`, so a given step always yields the
  // same area and the same profile: the card walks the roster in order instead
  // of stalling on a subset while the rest never get a turn.
  const areaIndex = step % AREA_COUNT
  const area = NETWORK_LOCATIONS[areaIndex]!
  const profile =
    profiles.length === 0 ? undefined : profiles[step % profiles.length]

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const observer = new IntersectionObserver(
      ([entry]) => setIsVisible(entry?.isIntersecting ?? false),
      { threshold: 0.12 }
    )
    observer.observe(root)
    return () => observer.disconnect()
  }, [])

  // The model: loaded once the map is near the screen and the page is idle, and
  // rebuilt only if the visitor changes their motion preference.
  useEffect(() => {
    const root = rootRef.current
    const stage = stageRef.current
    if (!root || !stage) return

    const cleanup: (() => void)[] = []
    let isCurrent = true
    const canvas = document.createElement("canvas")
    canvas.className = "absolute max-w-none"
    stage.replaceChildren(canvas)

    const giveUp = () => {
      if (isCurrent) setView("flat")
    }
    canvas.addEventListener("webglcontextlost", giveUp)
    cleanup.push(() => canvas.removeEventListener("webglcontextlost", giveUp))

    const build = async () => {
      const { createReliefScene } = await import("@/lib/relief/scene")
      if (!isCurrent) return

      const inset = { left: 0, top: 0 }
      let flagMiddle = 0

      const scene = await createReliefScene(canvas, {
        places: RELIEF_PLACES,
        palette: readPalette(root),
        still: reduceMotion,
        onArrive: ({ left, right }) => {
          const origin = canvas.getBoundingClientRect().left
          setSide(
            chooseSide(
              preferredSide.current,
              flagRef.current?.offsetWidth ?? 0,
              { left: origin + left, right: origin + right },
              document.documentElement.clientWidth
            )
          )
          setFlag((current) => (current === "furled" ? "flying" : current))
        },
        onTip: (tip) => {
          // The pole leans a little in perspective and the flag does not, so
          // they meet halfway down it.
          const x = tip.lean * flagMiddle - inset.left
          // Set on the flag alone: anywhere higher, and every frame would have
          // the browser restyle the whole map.
          const style = flagRef.current?.style
          if (!style) return
          style.setProperty("--pole-left", `${tip.left + x + SEAM}px`)
          style.setProperty("--pole-right", `${tip.right + x - SEAM}px`)
          style.setProperty("--pole-top", `${tip.y - inset.top + POLE_CAP}px`)
        },
      })
      if (!scene) return giveUp()
      if (!isCurrent) return scene.dispose()
      cleanup.push(() => scene.dispose())

      // The canvas reaches past the map on every side, so shadows and a turning
      // coastline are never cut off, but not past the edge of the page.
      let size = ""
      const fit = () => {
        const box = root.getBoundingClientRect()
        const pageWidth = document.documentElement.clientWidth
        const left = Math.round(Math.min(box.left, box.width * 0.5))
        const right = Math.round(
          Math.min(pageWidth - box.right, box.width * 0.3)
        )
        const above = Math.round(box.height * 0.12)
        const width = box.width + left + right
        const height = box.height + above * 2
        if (size === (size = `${left} ${width} ${height}`)) return
        Object.assign(inset, { left, top: above })
        flagMiddle = POLE_CAP + (flagRef.current?.offsetHeight ?? 0) / 2
        Object.assign(canvas.style, {
          left: `${-left}px`,
          top: `${-above}px`,
          width: `${width}px`,
          height: `${height}px`,
        })
        scene.resize(width, height, {
          x: left,
          y: above,
          width: box.width,
          height: box.height,
          mast: box.width < 400 ? 84 : 116,
        })
      }
      const resizing = new ResizeObserver(fit)
      resizing.observe(root)
      resizing.observe(document.documentElement)
      cleanup.push(() => resizing.disconnect())

      const theming = new MutationObserver(() =>
        scene.setPalette(readPalette(root))
      )
      theming.observe(document.documentElement, {
        attributeFilter: ["class"],
      })
      cleanup.push(() => theming.disconnect())

      if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
        const lean = ({ clientX, clientY }: PointerEvent) =>
          scene.lean(
            (clientX / window.innerWidth) * 2 - 1,
            (clientY / window.innerHeight) * 2 - 1
          )
        window.addEventListener("pointermove", lean, { passive: true })
        cleanup.push(() => window.removeEventListener("pointermove", lean))
      }

      fit()
      sceneRef.current = scene
      setView("relief")
    }

    const begin = () =>
      void build().catch((error: unknown) => {
        giveUp()
        reportError(error)
      })
    const beginWhenIdle = () => {
      if ("requestIdleCallback" in window) {
        const idle = window.requestIdleCallback(begin, { timeout: 1000 })
        cleanup.push(() => window.cancelIdleCallback(idle))
      } else {
        const timer = setTimeout(begin, 200)
        cleanup.push(() => clearTimeout(timer))
      }
    }
    const approach = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return
        approach.disconnect()
        beginWhenIdle()
      },
      { rootMargin: "200px" }
    )
    approach.observe(root)
    cleanup.push(() => approach.disconnect())

    return () => {
      isCurrent = false
      sceneRef.current = null
      for (const undo of cleanup) undo()
      setView("outline")
      setFlag("furled")
    }
  }, [reduceMotion])

  useEffect(() => {
    preferredSide.current = NETWORK_LOCATIONS[areaIndex]!.flag
    if (view !== "relief") return
    sceneRef.current?.visit(areaIndex)
  }, [view, areaIndex])

  useEffect(() => {
    const scene = sceneRef.current
    if (view !== "relief" || !isVisible) return
    scene?.start()
    return () => scene?.stop()
  }, [view, isVisible])

  useEffect(() => {
    sceneRef.current?.holdStill(isInteracting)
  }, [view, isInteracting])

  // Without a model there is no pole to wait for.
  useEffect(() => {
    if (view !== "flat" || flag !== "furled") return
    const timer = setTimeout(() => setFlag("flying"), 300)
    return () => clearTimeout(timer)
  }, [view, flag])

  useEffect(() => {
    if (reduceMotion || !isVisible || isInteracting) return
    if (flag === "flying") {
      const timer = setTimeout(() => setFlag("closing"), FLAG_HOLD)
      return () => clearTimeout(timer)
    }
    if (flag === "closing") {
      const timer = setTimeout(() => {
        setStep((current) => (current + 1) % sequenceSteps)
        setFlag("furled")
      }, FLAG_EXIT)
      return () => clearTimeout(timer)
    }
  }, [flag, isInteracting, isVisible, reduceMotion, sequenceSteps])

  return (
    <div
      ref={rootRef}
      className="@container relative mx-auto aspect-[4/5] w-full max-w-[420px] md:max-w-[520px]"
    >
      <div
        role="img"
        aria-label={`A three-dimensional map of the Philippines drawn in fine lines, focused on ${area.label}, with illustrative community markers.`}
        className="pointer-events-none"
      >
        <FlatMap coast={coast} hidden={view === "relief"} />
        <div
          ref={stageRef}
          className={cn(
            "transition-opacity duration-200",
            view === "relief" ? "opacity-100" : "opacity-0"
          )}
        />
      </div>

      <div
        key={step}
        ref={flagRef}
        className={cn(
          "absolute z-10 w-[160px] perspective-[720px] @min-[400px]:w-[236px]",
          view !== "relief" && "inset-x-0 bottom-0 mx-auto",
          view === "relief" && "top-0 left-0 will-change-transform",
          view === "relief" &&
            (side === "left"
              ? "translate-x-[calc(var(--pole-left)-100%)] translate-y-(--pole-top)"
              : "translate-x-(--pole-right) translate-y-(--pole-top)"),
          flag === "furled" && "invisible"
        )}
        inert={flag !== "flying"}
        onMouseEnter={() => setIsInteracting(true)}
        onMouseLeave={() => setIsInteracting(false)}
        onFocusCapture={() => setIsInteracting(true)}
        onBlurCapture={() => setIsInteracting(false)}
      >
        <div
          className={cn(
            side === "left"
              ? "origin-right [--shut:-90deg]"
              : "origin-left [--shut:90deg]",
            flag === "flying" &&
              "animate-[flag-open_800ms_cubic-bezier(0.33,0.4,0.15,1)_both]",
            flag === "closing" &&
              "animate-[flag-close_240ms_cubic-bezier(0.6,0,0.9,0.4)_both]"
          )}
        >
          {profile ? (
            <DeveloperFlag profile={profile} side={side} />
          ) : (
            <CommunityFlag side={side} />
          )}
        </div>
      </div>
    </div>
  )
}
