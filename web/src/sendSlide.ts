import { SEND_WINDOW_MS, SendWindow, slideSpec } from "./sendMotion.js"

const OWN = ".msg.bubble-mine"
const send = new SendWindow()
let watch: MutationObserver | null = null
let timer = 0

function stop(): void {
  watch?.disconnect()
  watch = null
  window.clearTimeout(timer)
}

// True while a send the user just pressed is waiting for its bubble.
export function sending(): boolean {
  return send.active(performance.now())
}

function reduced(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches
}

function slide(row: HTMLElement): void {
  const spec = slideSpec(reduced())
  if (spec === null || typeof row.animate !== "function") return
  row.style.willChange = "transform, opacity"
  const done = (): void => {
    row.style.willChange = ""
  }
  const run = row.animate(spec.keyframes, spec.options)
  run.addEventListener("finish", done)
  run.addEventListener("cancel", done)
}

function newestOwn(nodes: NodeList): HTMLElement | null {
  let found: HTMLElement | null = null
  nodes.forEach((node) => {
    if (!(node instanceof HTMLElement)) return
    if (node.matches(OWN)) found = node
    else node.querySelectorAll<HTMLElement>(OWN).forEach((row) => (found = row))
  })
  return found
}

// Call when Send is pressed. The first own bubble to appear afterwards slides in, once; the same row is never animated again.
export function beginSend(): void {
  stop()
  send.open(performance.now())
  if (reduced()) return
  watch = new MutationObserver((records) => {
    for (const record of records) {
      const row = newestOwn(record.addedNodes)
      if (row === null) continue
      if (send.claim(performance.now())) slide(row)
      stop()
      return
    }
  })
  watch.observe(document.body, { childList: true, subtree: true })
  timer = window.setTimeout(stop, SEND_WINDOW_MS)
}

// The send failed: nothing is coming.
export function endSend(): void {
  send.close()
  stop()
}
