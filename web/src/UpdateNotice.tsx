import { useRef, useState } from "react"
import { isUpdateView } from "../../src/shared/update.js"
import { requestUpdate } from "./api.js"
import { NOTE_HIDDEN, updateNotice, type NoticeAction } from "./updateNoticeText.js"

interface UpdateNoticeProps {
  // The update view from the server's state; left out by older servers.
  update: unknown
  refresh: () => void
  // Opens the What's new dialog.
  onWhatsNew: () => void
}

export function UpdateNotice({ update, refresh, onWhatsNew }: UpdateNoticeProps) {
  const firstBuild = useRef<string | null>(null)
  const [laterFor, setLaterFor] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const view = isUpdateView(update) ? update : null
  const buildId = view?.buildId ?? null
  if (firstBuild.current === null && buildId !== null) firstBuild.current = buildId
  const notice = updateNotice(update, firstBuild.current, laterFor)
  if (notice === null) return null
  const act = (action: NoticeAction): void => {
    if (action === "reload") window.location.reload()
    else if (action === "hide-note") setLaterFor(NOTE_HIDDEN)
    else if (action === "later") setLaterFor(view?.next ?? null)
    else
      void requestUpdate(action === "cancel").then((ok) => {
        setFailed(!ok)
        refresh()
      })
  }
  return (
    <div className={`banner update-notice${notice.tone === "error" ? " update-notice-error" : ""}`} role="status">
      {notice.parts.map((part, index) =>
        part.kind === "text" ? (
          <span key={index}>{part.text}</span>
        ) : part.kind === "link" ? (
          <a
            key={index}
            href={part.href}
            onClick={(event) => {
              event.preventDefault()
              onWhatsNew()
            }}
          >
            {part.text}
          </a>
        ) : (
          <button key={index} type="button" className="update-notice-button" onClick={() => act(part.action)}>
            {part.text}
          </button>
        ),
      )}
      {failed ? <span>Got6 did not take that. Try again.</span> : null}
    </div>
  )
}
