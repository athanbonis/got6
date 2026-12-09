import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react"
import type { ScreenPage } from "../../src/shared/screen.js"
import type { Agent } from "../../src/shared/types.js"
import { Dialog } from "./Dialog.js"
import { fetchScreen } from "./screenApi.js"
import { foldOutput, isAtBottom, mergeScreen, screenLines, screenStatus, type ScreenLine } from "./screenView.js"
import "./screen.css"

const POLL_MS = 2000

interface ScreenDialogProps {
  paneId: string
  agentName: string
  // The live agent; undefined once it is gone from the list.
  agent: Agent | undefined
  // A permission card is open for it.
  waiting: boolean
  // Opened from this reply: starts at its turn.
  messageId: string | null
  onClose: () => void
}

function Output({ text, error }: { text: string; error: boolean }) {
  const fold = foldOutput(text)
  const [open, setOpen] = useState(false)
  const className = `screen-output${error ? " screen-error" : ""}`
  if (!fold.folded) return <div className={className}>{text}</div>
  return (
    <div className={className}>
      {open ? text : fold.head}
      <button type="button" className="screen-fold" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "Fold" : `… +${fold.hiddenLines} lines (click to expand)`}
      </button>
    </div>
  )
}

function Line({ line }: { line: ScreenLine }) {
  return (
    <div className={`screen-line tone-${line.tone}${line.indent === 1 ? " screen-indent" : ""}`}>
      <div>{line.text}</div>
      {line.output !== null && <Output text={line.output} error={line.error} />}
    </div>
  )
}

// "See my screen": a read-only, live terminal view of the agent's whole session.
export function ScreenDialog({ paneId, agentName, agent, waiting, messageId, onClose }: ScreenDialogProps) {
  const [screen, setScreen] = useState<ScreenPage | null>(null)
  const [failed, setFailed] = useState(false)
  const [older, setOlder] = useState<"idle" | "loading" | "failed">("idle")
  const [following, setFollowing] = useState(messageId === null)
  const scroller = useRef<HTMLDivElement>(null)
  const shown = useRef<ScreenPage | null>(null)
  const followRef = useRef(messageId === null)
  // The height before older lines were put on top, so the view stays where it was.
  const heightBefore = useRef<number | null>(null)
  shown.current = screen

  const toBottom = useCallback(() => {
    const element = scroller.current
    if (element) element.scrollTop = element.scrollHeight
    followRef.current = true
    setFollowing(true)
  }, [])

  // The first page, then whatever came since, every few seconds while open.
  useEffect(() => {
    let stopped = false
    let timer: number | undefined
    const poll = async (): Promise<void> => {
      const current = shown.current
      if (current === null) return
      const page = await fetchScreen(paneId, { after: current.end })
      if (stopped) return
      if (page !== null && shown.current !== null) {
        shown.current = mergeScreen(shown.current, page, "newer")
        setScreen(shown.current)
      }
      timer = window.setTimeout(() => void poll(), page?.later === true ? 0 : POLL_MS)
    }
    void fetchScreen(paneId, messageId === null ? { latest: true } : { message: messageId }).then((page) => {
      if (stopped) return
      if (page === null) {
        setFailed(true)
        return
      }
      shown.current = page
      setScreen(page)
      timer = window.setTimeout(() => void poll(), page.later ? 0 : POLL_MS)
    })
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [paneId, messageId])

  const lines = useMemo(() => (screen === null ? [] : screenLines(screen.items)), [screen])

  useLayoutEffect(() => {
    const element = scroller.current
    if (!element) return
    if (heightBefore.current !== null) {
      element.scrollTop += element.scrollHeight - heightBefore.current
      heightBefore.current = null
    } else if (followRef.current) element.scrollTop = element.scrollHeight
  }, [lines])

  const onScroll = (): void => {
    const element = scroller.current
    if (!element) return
    const atBottom = isAtBottom(element)
    followRef.current = atBottom
    setFollowing(atBottom)
  }

  const showEarlier = (): void => {
    const current = shown.current
    if (current === null) return
    setOlder("loading")
    void fetchScreen(paneId, { before: current.start }).then((page) => {
      setOlder(page === null ? "failed" : "idle")
      if (page === null || shown.current === null) return
      const merged = mergeScreen(shown.current, page, "older")
      if (merged === shown.current) return
      heightBefore.current = scroller.current?.scrollHeight ?? null
      shown.current = merged
      setScreen(merged)
    })
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "End" || event.ctrlKey || event.metaKey || event.altKey) return
    event.preventDefault()
    toBottom()
  }

  return (
    <Dialog label={`${agentName}'s screen`} size="large" onClose={onClose}>
      <header className="dialog-head">
        <h2>{agentName}'s screen</h2>
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
      </header>
      <div className="screen" onKeyDown={onKeyDown}>
        {/* Focused first, so the arrow keys, Page Up/Down and End work at once. */}
        <div ref={scroller} className="screen-scroll" tabIndex={0} autoFocus role="log" aria-label={`What ${agentName} did`} onScroll={onScroll}>
          {screen === null && !failed && <div className="screen-line tone-note">Loading…</div>}
          {failed && <div className="screen-line tone-error">Could not load the screen.</div>}
          {screen !== null && screen.earlier && (
            <button type="button" className="screen-fold screen-earlier" disabled={older === "loading"} onClick={showEarlier}>
              {older === "loading" ? "Loading…" : older === "failed" ? "Could not load. Try again" : "Show earlier"}
            </button>
          )}
          {screen !== null && lines.length === 0 && <div className="screen-line tone-note">Nothing yet.</div>}
          {lines.map((line) => (
            <Line key={line.key} line={line} />
          ))}
        </div>
        {!following && screen !== null && (
          <button type="button" className="btn screen-jump" onClick={toBottom}>
            Jump to latest
          </button>
        )}
        <div className="screen-status" aria-live="polite">
          {screenStatus(agent, waiting)}
        </div>
      </div>
    </Dialog>
  )
}
