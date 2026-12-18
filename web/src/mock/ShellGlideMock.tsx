import { useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import { ShellCanvas } from "../shell/ShellCanvas.js"
import "./shellGlideMock.css"

// Mockup only (no Channel.tsx change). ?glidemock=1 plays: the shell breathes centred in the chat column, the reply arrives, the shell glides left and becomes the agent's avatar while the bubble comes in.
// ?glidephase=breathe|mid|settled freezes one moment. window.__glideSeek(ms) steps the timeline for video: ms < 0 is breathing, 0..GLIDE_MS the glide, beyond is settled.

export const GLIDE_MS = 400
const EASE = "cubic-bezier(.22,1,.36,1)"
const SHELL_PX = 44
const FILL = 0.68
const BOX = Math.round(SHELL_PX / FILL)
const AVATAR_PX = 22
// About halfway through the glide in distance (the ease-out is front-loaded, so this is early in time).
const MID_MS = 40
const BREATHE_MS = 2500
const HOLD_MS = 2000

const params = (): URLSearchParams => new URLSearchParams(window.location.search)
export const glideMockOn = (): boolean => params().get("glidemock") === "1"

interface Target {
  li: HTMLElement
  gutter: HTMLElement
  col: HTMLElement
  avatar: DOMRect
  feed: DOMRect
}

function findTarget(): Target | null {
  const feed = document.querySelector<HTMLElement>(".bubble-chat .feed")
  if (!feed) return null
  const items = Array.from(feed.querySelectorAll<HTMLElement>(":scope > li.msg.bubble-theirs"))
  const li = items[items.length - 1]
  const gutter = li?.querySelector<HTMLElement>(".msg-gutter")
  const col = li?.querySelector<HTMLElement>(".bubble-col")
  const av = li?.querySelector<HTMLElement>(".avatar")
  if (!li || !gutter || !col || !av) return null
  return { li, gutter, col, avatar: av.getBoundingClientRect(), feed: feed.getBoundingClientRect() }
}

function GlideShell() {
  const wrap = useRef<HTMLDivElement>(null)
  const [geo, setGeo] = useState<{ cx: number; cy: number; ax: number; ay: number } | null>(null)
  const anims = useRef<Animation[]>([])

  useEffect(() => {
    let stop = false
    let target: Target | null = null
    let lastTop = -1
    let still = 0
    const setup = (): void => {
      if (stop) return
      const t = findTarget()
      if (!t) return void requestAnimationFrame(setup)
      // Wait until the feed has stopped scrolling into place.
      still = t.avatar.top === lastTop ? still + 1 : 0
      lastTop = t.avatar.top
      if (still < 30) return void requestAnimationFrame(setup)
      target = t
      document.body.setAttribute("data-glide-ready", "")
      // The real avatar and bubble are invisible until the glide brings them in.
      const ax = t.avatar.left + t.avatar.width / 2
      const ay = t.avatar.top + t.avatar.height / 2
      setGeo({ cx: t.feed.left + t.feed.width / 2, cy: ay, ax, ay })
    }
    setup()
    return () => {
      stop = true
      void target
    }
  }, [])

  useEffect(() => {
    if (!geo) return
    const t = findTarget()
    const el = wrap.current
    if (!t || !el) return
    const dx = geo.ax - geo.cx
    const scale = AVATAR_PX / SHELL_PX
    const opt = { duration: GLIDE_MS, easing: EASE, fill: "both" as const }
    const list: Animation[] = [
      // The shell: centre → avatar spot, shrinking to avatar size; it hands over to the real avatar in the last part.
      el.animate([{ transform: "translateX(0) scale(1)" }, { transform: `translateX(${dx}px) scale(${scale})` }], opt),
      el.animate([{ opacity: 1 }, { opacity: 1, offset: 0.55 }, { opacity: 0 }], { ...opt, easing: "linear" }),
      t.gutter.animate([{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }], { ...opt, easing: "ease-out" }),
      // The bubble waits until the shell has cleared its text, then fades in and settles; all three end together.
      t.col.animate([{ opacity: 0, transform: "translateX(-10px)" }, { opacity: 0, transform: "translateX(-7px)", offset: 0.4 }, { opacity: 1, transform: "none" }], opt),
    ]
    anims.current = list
    const seek = (ms: number): void => list.forEach((a) => { a.pause(); a.currentTime = Math.min(Math.max(ms, 0), GLIDE_MS) })
    const w = window as unknown as { __glideSeek?: (ms: number) => void }
    w.__glideSeek = seek
    const phase = params().get("glidephase")
    if (phase === "breathe") seek(0)
    else if (phase === "mid") seek(MID_MS)
    else if (phase === "settled") seek(GLIDE_MS)
    else if (phase === "manual") seek(0)
    else {
      // Auto-play: breathe, the reply arrives, glide, hold, then loop.
      list.forEach((a) => a.pause())
      let timer = 0
      const run = (): void => {
        seek(0)
        timer = window.setTimeout(() => {
          list.forEach((a) => { a.currentTime = 0; a.play() })
          timer = window.setTimeout(run, GLIDE_MS + HOLD_MS)
        }, BREATHE_MS)
      }
      run()
      return () => window.clearTimeout(timer)
    }
    return undefined
  }, [geo])

  if (!geo) return null
  const pad = (BOX - SHELL_PX) / 2
  return (
    <div ref={wrap} className="glide-shell" aria-hidden="true" style={{ left: geo.cx - BOX / 2, top: geo.cy - BOX / 2, width: BOX, height: BOX }}>
      <ShellCanvas size="tiny" width={BOX} height={BOX} state="working" lookPx={SHELL_PX} />
      <span hidden>{pad}</span>
    </div>
  )
}

export function mountGlideMock(): void {
  if (document.getElementById("glide-mock-root")) return
  const host = document.createElement("div")
  host.id = "glide-mock-root"
  document.body.append(host)
  document.body.setAttribute("data-glidemock", "")
  createRoot(host).render(<GlideShell />)
}
