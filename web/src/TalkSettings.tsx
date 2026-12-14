import { clearTalkTimes, seconds, timesSummary, useTalkTimes } from "./talkTimes.js"

// Settings > Voice > Advanced: how fast the last talk turns were (kept in this browser only). The Talk switch itself is
// TalkSetup, at the top of the section.
export function TalkSettings() {
  const summary = timesSummary(useTalkTimes())
  if (summary === null) return null
  return (
    <div className="card" id="settings-row-talk">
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
    </div>
  )
}
