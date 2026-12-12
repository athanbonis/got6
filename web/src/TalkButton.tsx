import { talkLabel } from "./talkLoop.js"
import { useTalk } from "./useTalk.js"

// Talk mode (beta) on the Lead page: one button by the mic. Nothing at all unless Talk mode and voice input are on in
// Settings > Voice. A tap (or Esc) stops speech and listening; words not sent yet go into the box.
export function TalkButton(props: { paneId: string | null; leadName: string; onKeep: (text: string) => void; onAnswer?: () => void }) {
  const talk = useTalk(props)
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
