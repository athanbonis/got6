import { useState } from "react"
import { clearTalkTimes, seconds, timesSummary, useTalkTimes } from "./talkTimes.js"
import { saveVoiceServer, useVoiceServer } from "./voiceServer.js"

// Settings > Voice, "Talk mode (beta)": the switch, and how fast the last talk turns were (kept in this browser only).
export function TalkSettings() {
  const server = useVoiceServer()
  const summary = timesSummary(useTalkTimes())
  const [note, setNote] = useState<string | null>(null)
  const save = (on: boolean): void => {
    setNote(null)
    void saveVoiceServer("talkOn", on).then((ok) => {
      if (!ok) setNote("Could not save. Try again.")
    })
  }
  return (
    <div className="card" id="settings-row-talk">
      <div className="row">
        <div>
          <span className="name">Talk mode (beta)</span>
        </div>
        <div className="ctl">
          <span className="seg" role="group" aria-label="Talk mode">
            <button type="button" aria-pressed={!server.talkOn} onClick={() => save(false)}>
              Off
            </button>
            <button type="button" aria-pressed={server.talkOn} onClick={() => save(true)}>
              On
            </button>
          </span>
        </div>
        <div className="desc">
          A Talk button on the Lead page. Speak, pause, and it sends what you said to the lead, then reads the answer aloud with the voice above, and listens again. English only. Tap Talk or press Esc to stop; words not sent yet stay in the box. The messages are normal lead messages, shown as text and marked Talk.
          {server.talkOn && !server.voiceOn && " Turn on voice input above to use it."}
          {server.talkOn && " With a Claude lead, the answer starts before it is finished, from the lead's next restart (after it rests, or when Got6 restarts)."}
        </div>
      </div>
      {summary !== null && (
        <div className="row">
          <div>
            <span className="name">Last {summary.count} talk turns</span>
          </div>
          <div className="ctl">
            <button type="button" className="reset" onClick={clearTalkTimes}>
              Clear
            </button>
          </div>
          <div className="desc">
            From the end of your speech to the first sound: median {seconds(summary.median.totalMs)}, p90 {seconds(summary.p90.totalMs)}. Median parts: writing it down {seconds(summary.median.transcribeMs)}, the lead's first sentence {seconds(summary.median.leadMs)}, the voice {seconds(summary.median.voiceMs)}. {summary.early} of {summary.count} started before the lead had finished. Kept in this browser only.
          </div>
        </div>
      )}
      {note !== null && (
        <p className="muted small" role="status">
          {note}
        </p>
      )}
    </div>
  )
}
