import { talkLabel } from "./talkLoop.js"
import type { Talk } from "./useTalk.js"

// Talk mode (beta) on the Lead page: one button by the mic, in the chat's box and on the empty Lead page. Nothing at
// all unless Talk mode and voice input are on in Settings > Voice. A tap (or Esc) stops speech and listening; words not
// sent yet go into the box. The app keeps one Talk session (useTalk) for the page, so it goes on when the first
// message turns the empty page into the chat.
export function TalkButton({ talk }: { talk: Talk }) {
  if (!talk.shown) return null
  const on = talk.phase !== "off"
  return (
    <>
      <button type="button" className={`talk-btn${on ? " on" : ""}`} aria-pressed={on} title={on ? "Stop talking (Esc)" : "Talk with the lead (beta): it listens, sends when you pause, and reads the answer aloud"} onClick={talk.toggle}>
        {on ? `${talkLabel(talk.phase)} · Stop` : "Talk"}
      </button>
      {talk.problem !== null ? (
        <span className="inline-error small talk-note" role="alert">
          {talk.problem}
        </span>
      ) : (
        on && (
          <span className="muted small talk-note" role="status">
            {talk.heard ?? "Talk mode (beta). Speak, then pause."}
          </span>
        )
      )}
    </>
  )
}
