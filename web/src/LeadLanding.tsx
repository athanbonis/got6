import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react"
import type { Message } from "../../src/shared/types.js"
import { backParts, dockLines, landingAskKey, LANDING_SUGGESTIONS, type ChatCard } from "./leadChat.js"
import type { CardContext } from "./LeadCards.js"
import { LEAD_LANDING_BOX } from "./keptText.js"
import { MicButton, VoiceNote } from "./MicButton.js"
import { useInputVoice } from "./useInputVoice.js"
import { useKeptBox } from "./useKeptBox.js"
import { formatClock } from "./format.js"
import { LeadModeSwitch } from "./LeadModeSwitch.js"
import { useWide } from "./useWide.js"

// The calm view after time away: one small line back to the chat, the Shell, the question and state, a "Where we stand" button, the box and a few suggestions.

export interface SendOutcome {
  ok: boolean
  note: string | null
}

interface LandingProps {
  cards: readonly ChatCard[]
  // The lead chat's messages, oldest first; the last one's time is on the line back.
  messages: readonly Message[]
  state: string
  context: CardContext
  // Back to the chat; with a key, at that card; with text, the box keeps it.
  onReveal: (key: string | null, text: string) => void
  onSend: (text: string) => Promise<SendOutcome>
  // The Shell, centred above the question; left out when none.
  graph?: ReactNode
  // Asks the lead where we stand (null: one is already going).
  onStand?: () => Promise<SendOutcome | null>
}

export function LeadLanding({ cards, messages, state, context, onReveal: reveal, onSend, graph, onStand }: LandingProps) {
  const wide = useWide()
  const [text, setText] = useKeptBox(LEAD_LANDING_BOX)
  // The text goes to the chat box with the view, so it is not kept here too.
  const onReveal = useCallback(
    (key: string | null, words: string): void => {
      setText("")
      reveal(key, words)
    },
    [reveal, setText],
  )
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null)
  const sending = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  const voice = useInputVoice(input, setText)
  const id = useId()
  const textRef = useRef(text)
  textRef.current = text
  // Open items are counted on the line back; the list itself is in the chat.
  const { lines, more } = dockLines(cards, false)
  const open = lines.length + more
  const last = messages.at(-1)
  const askKey = landingAskKey(cards)
  // Back to the chat once only; a late answer to "Where we stand?" does not hand the text over again.
  const left = useRef(false)
  const leave = (key: string | null, typed: string): void => {
    if (left.current) return
    left.current = true
    onReveal(key, typed)
  }
  const leaveRef = useRef(leave)
  leaveRef.current = leave
  // Page Up goes back to the chat, as scrolling up does.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "PageUp") leaveRef.current(null, textRef.current)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
  // A waiting permission takes the owner to its card in the chat, keeping what is typed; not while a send is going, so nothing is sent twice (#82).
  useEffect(() => {
    if (askKey !== null && !busy) leaveRef.current(askKey, textRef.current)
  }, [askKey, busy])
  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (sending.current || text.trim() === "") return
    sending.current = true
    setBusy(true)
    setNote(null)
    const result = await onSend(text.trim())
    sending.current = false
    setBusy(false)
    // Kept on failure, so nothing typed is lost; on success the chat goes on below.
    if (!result.ok) return setNote({ text: result.note ?? "Not sent.", error: true })
    setText("")
    leave(null, "")
  }
  // The question goes to the lead as it is; what is typed here stays, and goes to the chat box with the view.
  const ask = async (stand: () => Promise<SendOutcome | null>): Promise<void> => {
    setNote(null)
    const result = await stand()
    if (result === null) return
    if (!result.ok) return setNote({ text: result.note ?? "Not sent.", error: true })
    leave(null, textRef.current)
  }
  return (
    <div className="lead-land" onWheel={(event) => event.deltaY < 0 && leave(null, text)}>
      <button type="button" className="lead-back" onClick={() => leave(null, text)}>
        <span aria-hidden="true">↑</span>
        {backParts(open, last === undefined ? null : formatClock(last.at)).map((part, index) => (
          <span key={part} className={index === 1 && open > 0 ? "needs" : undefined}>
            {index > 0 && <span className="lead-back-sep" aria-hidden="true">·</span>}
            {part}
          </span>
        ))}
      </button>
      <div className="lead-land-body">
        {graph}
        <h1>What should we get done?</h1>
        <p className="lead-land-state">{state}</p>
        {onStand !== undefined && (
          <button type="button" className="btn lead-stand-btn" disabled={!context.engineUp} onClick={() => void ask(onStand)}>
            Where we stand?
          </button>
        )}
        <form className="lead-big" onSubmit={(event) => void submit(event)}>
          <input ref={input} value={text} placeholder="What do you want to do?" aria-label={`Message ${context.leadName}`} aria-describedby={note !== null ? `${id}-note` : undefined} autoComplete="off" readOnly={busy} onChange={(event) => setText(event.target.value)} />
          {/* Desktop: Ask / Auto in the box's row, as in the chat's box. */}
          {wide && <LeadModeSwitch />}
          <MicButton voice={voice} />
          {/* The same round paper plane as every message box. */}
          <button type="submit" className="send-round" aria-label={busy ? "Sending" : "Send"} title="Send (Enter)" disabled={!context.engineUp || busy || text.trim() === ""}>
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 3 10 14M21 3l-7 18-4-7-7-4 18-7z" />
            </svg>
          </button>
        </form>
        <VoiceNote voice={voice} />
        {note !== null && (
          <p className={note.error ? "inline-error" : "muted small"} id={`${id}-note`} role="alert">
            {note.text}
          </p>
        )}
        <div className="lead-examples">
          {LANDING_SUGGESTIONS.map((example) => (
            <button
              key={example}
              type="button"
              className="lead-example"
              onClick={() => {
                setText(example)
                input.current?.focus()
              }}
            >
              {example}
            </button>
          ))}
        </div>
        <p className="lead-hello-fine lead-land-keys">
          Scroll up, click Chat or press <kbd>PgUp</kbd> for the whole chat.
        </p>
      </div>
    </div>
  )
}
