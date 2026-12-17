import { flightAt, newestOwn, SEND_MS, shouldFly, type Box } from "./sendMotion.js"

const OWN = ".bubble-chat .msg.bubble-mine .msg-bubble, .lead-chat .msg.bubble-mine .msg-bubble"
const WAIT_FRAMES = 4
const LOOK = ["padding", "border", "border-radius", "background-color", "color", "font", "line-height", "letter-spacing", "backdrop-filter", "-webkit-backdrop-filter", "box-shadow"]

function ownBubbles(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(OWN)).filter((element) => element.getClientRects().length > 0)
}

function box(rect: DOMRect): Box {
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
}

export interface Lift {
  input: HTMLElement | null
  from: Box | null
  before: Set<HTMLElement>
}

// Taken just before the send, while the text is still in the box.
export function liftOff(input: HTMLElement | null): Lift {
  return { input, from: input === null ? null : box(input.getBoundingClientRect()), before: new Set(ownBubbles()) }
}

// Looks for the new bubble for a few frames, then flies a copy from the box to it; silently nothing when it is not there.
// Moves transform and opacity only; the real bubble waits invisible and shows when the copy lands.
export function flyToBubble(lift: Lift): void {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches
  if (reducedMotion || typeof Element.prototype.animate !== "function") return
  let frames = 0
  const look = (): void => {
    const bubble = newestOwn(ownBubbles(), lift.before)
    if (bubble === null) {
      frames += 1
      if (frames < WAIT_FRAMES) requestAnimationFrame(look)
      return
    }
    const first = box(bubble.getBoundingClientRect())
    if (!shouldFly({ reducedMotion, fromComposer: true, from: lift.from, to: first })) return
    const words = bubble.querySelector(".msg-text")
    if (words === null) return
    // A copy of the real bubble's look (padding, colours, border, font), with its words and ticks, so nothing changes when it is revealed.
    const ghost = document.createElement("div")
    ghost.className = "send-ghost"
    ghost.setAttribute("aria-hidden", "true")
    ghost.appendChild(words.cloneNode(true))
    const ticks = bubble.querySelector(".msg-ticks")
    if (ticks !== null) ghost.appendChild(ticks.cloneNode(true))
    const style = getComputedStyle(bubble)
    for (const name of LOOK) ghost.style.setProperty(name, style.getPropertyValue(name))
    // Starts centred in the message box, never taller than it spills.
    const from: Box = { ...(lift.from as Box), top: (lift.from as Box).top + ((lift.from as Box).height - first.height) / 2 }
    let sized = ""
    const size = (rect: Box): void => {
      const next = `${rect.width}x${rect.height}`
      if (next === sized) return
      sized = next
      ghost.style.width = `${rect.width}px`
      ghost.style.height = `${rect.height}px`
    }
    size(first)
    document.body.appendChild(ghost)
    bubble.style.opacity = "0"
    lift.input?.setAttribute("data-flying", "")
    const done = (): void => {
      bubble.style.opacity = ""
      ghost.remove()
      lift.input?.removeAttribute("data-flying")
    }
    const start = performance.now()
    const step = (now: number): void => {
      if (!bubble.isConnected) return done()
      const progress = Math.min(1, (now - start) / SEND_MS)
      // The bubble may still move (scroll to the bottom, the cards); aim at where it is now.
      const rect = box(bubble.getBoundingClientRect())
      size(rect)
      const at = flightAt(from, rect, progress)
      // On whole device pixels, as the real bubble is painted, so the text does not shift when it is revealed.
      const dpr = window.devicePixelRatio || 1
      ghost.style.transform = `translate(${Math.round(at.x * dpr) / dpr}px, ${Math.ceil(at.y * dpr - 0.01) / dpr}px)`
      ghost.style.opacity = String(at.opacity)
      if (progress < 1) requestAnimationFrame(step)
      else done()
    }
    step(start)
  }
  requestAnimationFrame(look)
}
