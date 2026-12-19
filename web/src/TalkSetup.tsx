import { useEffect, useRef, useState } from "react"
import { autoDownload, talkSaves, talkSetupPhase, talkStatusText, talkSwitchOn } from "./talkSetupView.js"
import { fetchDownloadStatus, percentOf, runDownload, serverApi, type DownloadStatus } from "./voiceDownload.js"
import { ensureVoiceModel, hasWebGpu, onPhone, stopVoice } from "./voiceEngine.js"
import { chooseModel } from "./voiceModel.js"
import { useVoicePrefs } from "./voicePrefs.js"
import { saveVoiceServer, useVoiceServer } from "./voiceServer.js"

// Settings > Voice: one switch for Talk. On sets Talk mode and voice input, then gets the speech model by itself; the
// rest of the voice settings are under Advanced.
export function TalkSetup() {
  const server = useVoiceServer()
  const [prefs, savePrefs] = useVoicePrefs()
  const [gpu, setGpu] = useState<boolean | null>(null)
  const [download, setDownload] = useState<DownloadStatus | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const alive = useRef(true)
  const model = gpu === null ? null : chooseModel(prefs.model, gpu, onPhone())
  const phase = talkSetupPhase(server, download)
  const on = talkSwitchOn(server)

  useEffect(() => {
    alive.current = true
    void hasWebGpu().then((found) => alive.current && setGpu(found))
    return () => {
      alive.current = false
    }
  }, [])
  useEffect(() => {
    if (model === null || !on) return
    void fetchDownloadStatus(model.manifestId).then((found) => alive.current && setDownload(found))
  }, [model?.manifestId, on])

  const fetchModel = (): void => {
    if (model === null) return
    void runDownload(model.manifestId, (next) => alive.current && setDownload(next), serverApi, () => alive.current).then((last) => {
      if (alive.current && last.phase === "ready") void ensureVoiceModel(prefs)
    })
  }
  // Talk on and nothing downloaded yet (also right after the reload that turning it on makes): start now. A download
  // still running elsewhere is followed.
  useEffect(() => {
    if (autoDownload(phase, download) || download?.phase === "downloading") fetchModel()
    else if (phase === "ready") void ensureVoiceModel(prefs)
  }, [phase, download?.phase])

  const flip = async (next: boolean): Promise<void> => {
    setNote(null)
    setBusy(true)
    if (!next) stopVoice()
    for (const id of talkSaves(next, server)) {
      const ok = id === "voiceOn" ? await savePrefs({ ...prefs, on: next }) : await saveVoiceServer(id, next)
      if (!ok) {
        setNote("Could not save. Try again.")
        break
      }
    }
    if (alive.current) setBusy(false)
  }

  const percent = download === null ? 0 : percentOf(download)
  const status = talkStatusText(phase, server.speakEngine, percent)
  return (
    <div className="card talk-setup" id="settings-row-talkSetup">
      <div className="row">
        <div>
          <span className="name">Talk mode</span>
        </div>
        <div className="ctl">
          <button type="button" className="sw" role="switch" aria-checked={on} aria-label="Talk mode" disabled={busy || !server.known} onClick={() => void flip(!on)} />
        </div>
        <div className="desc">Talk with the lead like a call: it listens, sends when you pause, and answers out loud. Speech is turned into text on this computer. The first time, Got6 downloads the speech model{model === null ? "" : ` (about ${model.megabytes} MB)`} and the browser asks for the mic.</div>
      </div>
      {status !== "" && (
        <div className="row">
          <div className="desc" role="status">
            {status}
            {phase === "downloading" && <progress className="voice-progress" max={100} value={percent} aria-label="Speech model download" />}
            {phase === "failed" && (
              <>
                {" "}
                <button type="button" className="btn" onClick={fetchModel}>
                  Try again
                </button>
              </>
            )}
          </div>
        </div>
      )}
      {note !== null && (
        <p className="inline-error small" role="alert">
          {note}
        </p>
      )}
    </div>
  )
}
