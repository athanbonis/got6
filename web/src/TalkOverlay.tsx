import { useEffect, useRef } from "react"
import { overlayView } from "./talkOverlayView.js"
import type { Talk } from "./useTalk.js"

// Talk mode, full screen over the chat while it runs: the state, the owner's words, the lead's answer as it is
// spoken, and End. Esc ends it too (useTalk). Nothing here sends or keeps text: the chat still shows every message.
export function TalkOverlay({ talk }: { talk: Talk }) {
  const end = useRef<HTMLButtonElement>(null)
  const on = talk.phase !== "off"
  useEffect(() => {
    if (on) end.current?.focus()
  }, [on])
  if (!on) return null
  const view = overlayView(talk.phase, talk.heard, talk.reply, talk.partial)
  return (
    <div className="talk-overlay" role="dialog" aria-modal="true" aria-label="Talking with the lead">
      <div className="talk-top">
        <span className="talk-live" aria-hidden="true" />
        Talking with the lead
      </div>
      <div className="talk-middle">
        <div className={`talk-orb ${view.orb}`} aria-hidden="true">
          <svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4" />
          </svg>
        </div>
        <div className="talk-label" role="status" aria-live="polite">
          {view.label}
        </div>
        {view.text !== null && <p className={`talk-text ${view.who ?? ""}`}>{view.text}</p>}
        {view.hint !== "" && <p className="talk-hint">{view.hint}</p>}
      </div>
      <div className="talk-bottom">
        <button ref={end} type="button" className="talk-end" aria-label="End talk (Esc)" title="End talk (Esc)" onClick={talk.toggle}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
        <span className="talk-hint">Esc ends talk. Words not sent yet go into the message box.</span>
      </div>
    </div>
  )
}
