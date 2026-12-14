import { talkElsewhereText } from "./presence.js"
import type { Talk } from "./useTalk.js"

// Talk mode on the Lead page: a round button next to Send, since talking is another way to message the lead. Nothing
// at all unless Talk mode is on in Settings > Voice. While Talk runs the overlay covers the page and has its own End;
// a tap here (or Esc) stops it too. What went wrong last shows before the button, and so does Talk on another device.
export function TalkButton({ talk }: { talk: Talk }) {
  if (!talk.shown) return null
  const on = talk.phase !== "off"
  return (
    <>
      {talk.elsewhere !== null && talk.phase === "off" && (
        <span className="muted small talk-note" role="status">
          {talkElsewhereText(talk.elsewhere)} ·{" "}
          <button type="button" className="link small" onClick={talk.takeHere}>
            Take it here
          </button>
        </span>
      )}
      {talk.problem !== null && (
        <span className="inline-error small talk-note" role="alert">
          {talk.problem}
        </span>
      )}
      <button type="button" className={`talk-round${on ? " on" : ""}`} aria-pressed={on} aria-label={on ? "Stop talking" : "Talk"} title={on ? "Stop talking (Esc)" : "Talk with the lead: it listens, sends when you pause, and answers out loud"} onClick={talk.toggle}>
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4" />
        </svg>
      </button>
    </>
  )
}
