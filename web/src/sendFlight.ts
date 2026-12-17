import { flightFrom, newestOwn, SEND_EASE, SEND_MS, shouldFly, type Box } from "./sendMotion.js"

const OWN = ".bubble-chat .msg.bubble-mine .msg-bubble, .lead-chat .msg.bubble-mine .msg-bubble"
const WAIT_FRAMES = 4

function ownBubbles(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(OWN)).filter((element) => element.getClientRects().length > 0)
}

function box(rect: DOMRect): Box {
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
}

export interface Lift {
  from: Box | null
  before: Set<HTMLElement>
}

// Taken just before the send, while the text is still in the box.
export function liftOff(input: HTMLElement | null): Lift {
  return { from: input === null ? null : box(input.getBoundingClientRect()), before: new Set(ownBubbles()) }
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
    const to = box(bubble.getBoundingClientRect())
    if (!shouldFly({ reducedMotion, fromComposer: true, from: lift.from, to })) return
    const { dx, dy } = flightFrom(lift.from as Box, to)
    const words = bubble.querySelector(".msg-text")
    if (words === null) return
    // Only the words, in a bubble of their own; the real one keeps its ticks and buttons.
    const ghost = document.createElement("div")
    ghost.className = "send-ghost"
    ghost.setAttribute("aria-hidden", "true")
    ghost.appendChild(words.cloneNode(true))
    Object.assign(ghost.style, { left: `${to.left}px`, top: `${to.top}px`, width: `${to.width}px` })
    document.body.appendChild(ghost)
    bubble.style.opacity = "0"
    const done = (): void => {
      bubble.style.opacity = ""
      ghost.remove()
    }
    try {
      const run = ghost.animate(
        [
          { transform: `translate(${dx}px, ${dy}px)`, opacity: 0.55 },
          { transform: "translate(0, 0)", opacity: 1 },
        ],
        { duration: SEND_MS, easing: SEND_EASE },
      )
      run.onfinish = done
      run.oncancel = done
    } catch {
      done()
    }
  }
  requestAnimationFrame(look)
}
