import { useEffect, useRef } from "react"
import { flushSync } from "react-dom"
import { nearBottom } from "../feedScroll.js"
import { anyMenuOpen } from "../Menu.js"
import { windowUnfocused } from "../notify.js"
import { speakingNow } from "../speech.js"
import type { ShellEvent } from "./leadShellMachine.js"
import { LOOK_MS, pointerMoved, restStep, SLEPT_MS, startRest, typedForChat, type Rest, type RestEvent } from "./shellAfterIdle.js"

// Anything open, being written or being recorded. Read from the page, so a new dialog or menu counts by itself.
const OPEN = [
  '[role="dialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  "aside.details",
  ".panels-drawer",
  '.lead-home .composer-tools[aria-expanded="true"]',
  '.lead-home .lead-rail-plus[aria-expanded="true"]',
  ".lead-home .attachments",
  ".lead-home .paste-chips",
  ".lead-home .reply-strip",
  ".lead-home .mic.on",
  '.lead-home .voice-note[role="status"]',
  // The lead is writing; messages below the view.
  ".lead-home .ls-dots-row",
  ".lead-home .feed-new-pill",
].join(",")
const FIELDS = '.lead-home textarea:not([readonly]), .lead-home input:not([readonly]):not([type="checkbox"]):not([type="radio"])'

function pageBusy(): boolean {
  if (anyMenuOpen() || speakingNow() !== null || document.querySelector(OPEN) !== null) return true
  if ((window.getSelection()?.toString() ?? "").trim() !== "") return true
  return Array.from(document.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>(FIELDS)).some((field) => field.value.trim() !== "")
}

function chatAtEnd(): boolean {
  const feed = document.querySelector(".lead-home .feed")
  return feed === null || nearBottom(feed)
}

export interface ShellAfterIdleOptions {
  // The chat is in front (never on the first-run page).
  chat: boolean
  // What the page knows and does not show as a field or an open box: an ask, the lead at work.
  busy: boolean
  send: (event: ShellEvent) => void
  // The lead's last message; null while there is none.
  lastId: string | null
  // The message under the "New since" divider.
  newId: string | null
  cards: number
  // A new object with every answer from the server.
  snapshot: object | null
  // Asks the server now; done when that answer is in.
  refresh: () => Promise<void>
  // Back after a while and the server has answered; acted: the owner did something meanwhile.
  onFresh: (acted: boolean) => void
}

// Opens the shell after SHELL_AFTER_MS without the owner (shellAfterIdle.ts has the rule).
export function useShellAfterIdle(options: ShellAfterIdleOptions): void {
  const latest = useRef(options)
  latest.current = options
  const rest = useRef<Rest | null>(null)
  if (rest.current === null) rest.current = startRest(Date.now())
  // Waiting for an answer newer than this one, and asked for after the return: one already on its way may be old.
  const waiting = useRef<{ snapshot: object | null; acted: boolean; asked: boolean } | null>(null)
  // The chat box that had focus when the shell opened by itself, and the button that has it now.
  const held = useRef<{ field: HTMLElement; button: Element | null; at: number } | null>(null)

  const feed = (event: RestEvent): void => {
    const step = restStep(rest.current ?? startRest(Date.now()), event, Date.now())
    rest.current = step.rest
    if (!step.open) return
    const field = document.activeElement
    flushSync(() => latest.current.send("idle"))
    held.current = field instanceof HTMLElement && field.matches(".ls-chat textarea, .ls-chat input") ? { field, button: document.activeElement, at: Date.now() } : null
  }
  const look = (): void => {
    if (!document.hidden) feed({ type: "look", page: { chat: latest.current.chat, busy: latest.current.busy || pageBusy(), atEnd: chatAtEnd() } })
  }
  const ask = (): void => {
    if (rest.current?.stale !== true) return
    const wait = { snapshot: latest.current.snapshot, acted: false, asked: false }
    waiting.current = wait
    // After the render that shows what came.
    void latest.current.refresh().then(() => window.setTimeout(() => {
      wait.asked = true
      answered()
    }, 0))
  }
  const answered = (): void => {
    const wait = waiting.current
    if (wait === null || !wait.asked || wait.snapshot === latest.current.snapshot) return
    waiting.current = null
    latest.current.onFresh(wait.acted)
    feed({ type: "fresh" })
    // After the render that shows the divider.
    window.setTimeout(look, 0)
  }

  const { lastId, newId, cards, snapshot } = options
  const lastSeen = useRef(lastId)
  useEffect(() => {
    const was = lastSeen.current
    lastSeen.current = lastId
    if (lastId !== null && was !== null && was !== lastId) feed({ type: "news", seen: latest.current.chat && !windowUnfocused() })
  }, [lastId])
  useEffect(() => {
    if (newId !== null) feed({ type: "news", seen: false })
  }, [newId])
  useEffect(() => feed({ type: "stir" }), [cards])
  // A failed ask is made good by the next poll.
  useEffect(() => answered(), [snapshot])

  useEffect(() => {
    let looked = Date.now()
    const timer = window.setInterval(() => {
      const slept = !document.hidden && Date.now() - looked > SLEPT_MS
      looked = Date.now()
      if (slept && waiting.current === null) {
        feed({ type: "back" })
        ask()
      }
      look()
    }, LOOK_MS)
    let at: { x: number; y: number } | null = null
    const act = (): void => {
      if (waiting.current !== null) waiting.current.acted = true
      feed({ type: "act" })
    }
    const onMove = (event: PointerEvent): void => {
      const to = { x: event.screenX, y: event.screenY }
      if (!pointerMoved(at, to)) return
      const first = at === null
      at = to
      if (!first) act()
    }
    // The app scrolls the chat too, so a scroll alone restarts the time but reads nothing.
    const onScroll = (): void => feed({ type: "stir" })
    const onVisible = (): void => {
      looked = Date.now()
      if (document.hidden) return feed({ type: "left" })
      feed({ type: "back" })
      ask()
    }
    const onKey = (event: KeyboardEvent): void => {
      const box = held.current
      if (box !== null) {
        if (latest.current.chat || document.activeElement !== box.button) held.current = null
        else if (typedForChat(event, Date.now() - box.at)) {
          // The chat comes back with its box focused before the browser puts the letter in.
          held.current = null
          event.stopPropagation()
          flushSync(() => latest.current.send("back"))
          box.field.focus({ preventScroll: true })
        }
      }
      act()
    }
    const passive = { capture: true, passive: true }
    const acts = ["pointerdown", "touchstart", "touchmove", "wheel"] as const
    for (const name of acts) window.addEventListener(name, act, passive)
    window.addEventListener("pointermove", onMove, passive)
    window.addEventListener("scroll", onScroll, passive)
    window.addEventListener("keydown", onKey, true)
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      window.clearInterval(timer)
      for (const name of acts) window.removeEventListener(name, act, true)
      window.removeEventListener("pointermove", onMove, true)
      window.removeEventListener("scroll", onScroll, true)
      window.removeEventListener("keydown", onKey, true)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [])
}
