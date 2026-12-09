import { useEffect, useRef, useState } from "react"
import { downloadNote, fetchDownloadStatus, NO_DOWNLOAD, percentOf, runDownload, serverApi, type DownloadStatus } from "./voiceDownload.js"

// Download button, progress and the plain note for one pinned model. The server does the download.
export function VoiceModelDownload({ modelId, megabytes, onReady }: { modelId: string; megabytes: number; onReady?: () => void }) {
  const [status, setStatus] = useState<DownloadStatus>(NO_DOWNLOAD)
  const alive = useRef(true)
  const ready = useRef(onReady)
  ready.current = onReady

  const begin = (): void => {
    void runDownload(modelId, (next) => alive.current && setStatus(next), serverApi, () => alive.current).then((last) => {
      if (alive.current && last.phase === "ready") ready.current?.()
    })
  }

  useEffect(() => {
    alive.current = true
    void fetchDownloadStatus(modelId).then((found) => {
      if (!alive.current || found === null) return
      setStatus(found)
      // Back on the page while it still downloads: follow it again.
      if (found.phase === "downloading") begin()
    })
    return () => {
      alive.current = false
    }
  }, [modelId])

  const percent = percentOf(status)
  return (
    <div className="voice-status" role="status">
      <p className="muted small">{downloadNote(megabytes)}</p>
      {status.phase === "downloading" && (
        <>
          Downloading the voice model: {percent}%
          <progress className="voice-progress" max={100} value={percent} aria-label="Model download" />
        </>
      )}
      {status.phase === "ready" && "Voice model ready."}
      {(status.phase === "none" || status.phase === "failed") && (
        <>
          {status.phase === "failed" && <span className="inline-error">{status.error ?? "Could not download the voice model."} </span>}
          <button type="button" className="btn" onClick={begin}>
            {status.phase === "failed" ? "Try again" : "Download voice model"}
          </button>
        </>
      )}
    </div>
  )
}
