import { useLayoutEffect, useRef, useState, type RefObject } from "react"
import { useReducedMotion } from "../useReducedMotion.js"
import { messageDomId } from "../MessageItem.js"
import type { ShellState } from "./shellGeometry.js"
import { decideGlide, TINY_SHELL_PX, FADE_MS, GLIDE_EASE, GLIDE_MS, glideMove, glideOffsets, snapshotOf, type Glide, type GlideMessage, type GlideSnapshot } from "./shellGlide.js"

export interface ShellGlideView {
  // The shell is on screen: breathing, or gliding home.
  show: boolean
  // While a glide runs the shell is placed by hand in the feed (content coordinates of its last spot).
  placed: { x: number; y: number } | null
  state: ShellState
  tail: RefObject<HTMLLIElement | null>
}

interface Options {
  feed: RefObject<HTMLElement | null>
  spaceId: string
  // The lead chat, with a reply pending.
  pending: boolean
  messages: readonly GlideMessage[]
  state: ShellState
}

// The shell breathes in the feed while a reply is pending; a reply that arrives live while it shows turns it into that reply's avatar. Thin: the rules are in shellGlide.ts.
export function useShellGlide({ feed, spaceId, pending, messages, state }: Options): ShellGlideView {
  const reduced = useReducedMotion()
  const tail = useRef<HTMLLIElement>(null)
  const prev = useRef<GlideSnapshot | null>(null)
  // Where the shell last rested: x in the feed, y from the feed's top edge on screen (the feed may scroll to the new reply before the glide starts; the shell keeps its place on screen).
  const rest = useRef<{ x: number; y: number } | null>(null)
  const lastState = useRef<ShellState>(state)
  const [glide, setGlide] = useState<Glide | null>(null)

  const next = glide ?? decideGlide(prev.current, { spaceId, messages, reduced, inFlight: false })
  if (glide === null && next !== null) setGlide(next)
  const running = glide ?? next
  if (pending && running === null) lastState.current = state

  useLayoutEffect(() => {
    prev.current = snapshotOf(spaceId, pending, messages)
    const li = tail.current
    const el = feed.current
    if (pending && running === null && li && el) rest.current = { x: li.offsetLeft + li.offsetWidth / 2, y: li.offsetTop + li.offsetHeight / 2 - el.scrollTop }
  })

  useLayoutEffect(() => {
    if (glide === null) return
    const done = (): void => setGlide(null)
    const li = tail.current
    const el = feed.current
    const seen = rest.current
    const target = document.getElementById(messageDomId(glide.id))
    if (!li || !el || !seen || !target || typeof li.animate !== "function") return done()
    const gutter = target.querySelector<HTMLElement>(".msg-gutter")
    const col = target.querySelector<HTMLElement>(".bubble-col")
    const avatar = target.querySelector<HTMLElement>(".avatar")
    // Where the shell is now, in feed content coordinates (the feed may have scrolled since).
    const from = { x: seen.x, y: seen.y + el.scrollTop }
    li.style.left = `${from.x - TINY_SHELL_PX / 2}px`
    li.style.top = `${from.y - TINY_SHELL_PX / 2}px`
    const anims: Animation[] = []
    const run = (node: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions): void => {
      anims.push(node.animate(frames, { fill: "both", ...options }))
    }
    if (glide.kind === "fade" || !gutter || !col || !avatar) {
      // No movement: the shell fades out as the whole reply row fades in.
      run(li, [{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, easing: "ease-out" })
      run(target, [{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: "ease-out" })
    } else {
      const box = el.getBoundingClientRect()
      const a = avatar.getBoundingClientRect()
      const to = { x: a.left - box.left + el.scrollLeft + a.width / 2, y: a.top - box.top + el.scrollTop + a.height / 2 }
      const { dx, dy, scale } = glideMove(from, to)
      const { travel, swap } = glideOffsets()
      const opt: KeyframeAnimationOptions = { duration: GLIDE_MS, easing: "linear" }
      const end = `translate(${dx}px, ${dy}px) scale(${scale})`
      // The shell travels, lands exactly on the avatar, then the real avatar mark takes over in one aligned frame.
      run(li, [{ transform: "none", easing: GLIDE_EASE }, { transform: end, offset: travel }, { transform: end }], opt)
      run(li, [{ opacity: 1 }, { opacity: 1, offset: travel }, { opacity: 0, offset: swap }, { opacity: 0 }], opt)
      run(gutter, [{ opacity: 0 }, { opacity: 0, offset: travel }, { opacity: 1, offset: swap }, { opacity: 1 }], opt)
      // The bubble comes in only once the shell is home.
      run(col, [{ opacity: 0, transform: "translateX(-8px)" }, { opacity: 0, transform: "translateX(-8px)", offset: travel, easing: "ease-out" }, { opacity: 1, transform: "none" }], opt)
    }
    const last = anims[anims.length - 1]
    if (last) last.onfinish = done
    return () => {
      for (const a of anims) a.cancel()
    }
  }, [glide])

  const show = pending || glide !== null || running !== null
  return { show, placed: running !== null && rest.current !== null && feed.current !== null ? { x: rest.current.x, y: rest.current.y + feed.current.scrollTop } : null, state: lastState.current, tail }
}
