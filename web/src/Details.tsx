import { formatWorked } from "./format.js"
import { useEffect, useState, type ReactNode } from "react"
import type { TranscriptItem } from "../../src/shared/types.js"
import { fetchTranscript } from "./api.js"
import type { ReplyMessage } from "./derive.js"
import { LinkedText } from "./LinkedText.js"
import { linkify } from "./linkify.js"
import { AgentTag } from "./TeamList.js"

type Load = { state: "loading" } | { state: "failed" } | { state: "ready"; items: TranscriptItem[] }

interface DetailsProps {
  message: ReplyMessage
  // The live agent's name now, else the one stored on the message.
  agentName: string
  myName: string
  // How long it took from the prompt it answers; null when not known.
  workedMs: number | null
  onClose: () => void
  // The agent's switches, when it is live.
  controls?: ReactNode
  // Kind word and model, "Claude Opus".
  tag: string | null
}

function Item({ item, agentName, myName }: { item: TranscriptItem; agentName: string; myName: string }) {
  if (item.role === "tool") return <li className="muted small tool">used {item.text}</li>
  return (
    <li className="transcript-item">
      <div className="who">{item.role === "user" ? myName : agentName}</div>
      <div className="msg-text">
        <LinkedText pieces={linkify(item.text)} />
      </div>
    </li>
  )
}

export function Details({ message, agentName, myName, workedMs, onClose, controls, tag }: DetailsProps) {
  const [load, setLoad] = useState<Load>({ state: "loading" })

  useEffect(() => {
    let current = true
    setLoad({ state: "loading" })
    fetchTranscript(message.id).then((items) => {
      if (current) setLoad(items ? { state: "ready", items } : { state: "failed" })
    })
    return () => {
      current = false
    }
  }, [message.id])

  return (
    <aside className="details" aria-label="Details">
      <header className="channel-head">
        <h2>
          Details · {agentName}
          {tag !== null && <AgentTag text={tag} />}
        </h2>
        <button type="button" className="btn" onClick={onClose} autoFocus>
          Close
        </button>
      </header>
      {workedMs !== null && <p className="muted small pad">Worked for {formatWorked(workedMs)}</p>}
      {load.state === "loading" && <p className="muted pad">Loading…</p>}
      {load.state === "failed" && <p className="inline-error pad">Could not load the transcript.</p>}
      {load.state === "ready" && load.items.length === 0 && <p className="muted pad">No transcript for this message.</p>}
      {load.state === "ready" && load.items.length > 0 && (
        <ol className="transcript">
          {load.items.map((item, index) => (
            <Item key={index} item={item} agentName={agentName} myName={myName} />
          ))}
        </ol>
      )}
      {controls}
    </aside>
  )
}
