import { useEffect, useState } from "react"
import type { ActivityEntry } from "../../src/shared/activity.js"
import type { ActionIconName } from "./actionIcons.js"
import { ActionIcon } from "./ActionIcon.js"
import { isLongOutput, lineCount, timelineOf, type TimelineIcon, type TimelineItem } from "./activityTimeline.js"
import { fetchActivity } from "./api.js"
import { CodeBlock } from "./CodeBlock.js"
import type { ReplyMessage } from "./derive.js"

const ICONS: Record<TimelineIcon, ActionIconName> = {
  command: "command",
  read: "fileRead",
  edit: "rename",
  search: "search",
  web: "web",
  helper: "delegate",
  other: "code",
  permission: "shield",
  error: "alert",
  usage: "check",
  sleep: "check",
}

type Load = { state: "loading" } | { state: "failed" } | { state: "ready"; entries: ActivityEntry[]; next: number | null; more: "idle" | "loading" | "failed" }

function Output({ item }: { item: TimelineItem }) {
  const text = item.output ?? ""
  const [shown, setShown] = useState(!isLongOutput(text))
  if (!shown) {
    return (
      <button type="button" className="link" onClick={() => setShown(true)}>
        Show {item.outputLabel.toLowerCase()} ({lineCount(text)} lines)
      </button>
    )
  }
  return (
    <>
      <div className="step-label">{item.outputLabel}</div>
      <CodeBlock text={text} className={`rt-pre step-code${item.error ? " step-error" : ""}`} />
    </>
  )
}

function Step({ item }: { item: TimelineItem }) {
  const [open, setOpen] = useState(false)
  const hasBody = item.input !== null || item.output !== null
  const head = (
    <>
      <ActionIcon name={ICONS[item.icon]} />
      <span className="step-title">{item.title}</span>
      {item.summary !== "" && <span className="step-summary truncate">{item.summary}</span>}
      {item.error && <span className="step-flag">failed</span>}
    </>
  )
  return (
    <li className={`step${item.byHelper ? " by-helper" : ""}${item.error ? " has-error" : ""}`}>
      {hasBody ? (
        <button type="button" className="step-head" aria-expanded={open} onClick={() => setOpen(!open)}>
          {head}
        </button>
      ) : (
        <div className="step-head">{head}</div>
      )}
      {open && hasBody && (
        <div className="step-body">
          {item.input !== null && (
            <>
              <div className="step-label">Input</div>
              <CodeBlock text={item.input} className="rt-pre step-code" />
            </>
          )}
          {item.output !== null && <Output item={item} />}
        </div>
      )}
    </li>
  )
}

// The "What it did" panel: every step of one reply's turn, folded until asked.
export function WhatItDid({ message, agentName, onClose }: { message: ReplyMessage; agentName: string; onClose: () => void }) {
  const [load, setLoad] = useState<Load>({ state: "loading" })

  useEffect(() => {
    let current = true
    setLoad({ state: "loading" })
    void fetchActivity(message.id, 0).then((page) => {
      if (current) setLoad(page ? { state: "ready", entries: page.entries, next: page.next, more: "idle" } : { state: "failed" })
    })
    return () => {
      current = false
    }
  }, [message.id])

  const loadMore = (): void => {
    if (load.state !== "ready" || load.next === null) return
    const shown = load
    setLoad({ ...shown, more: "loading" })
    void fetchActivity(message.id, shown.next ?? 0).then((page) => {
      setLoad((now) => {
        if (now.state !== "ready" || now.entries !== shown.entries) return now
        return page ? { state: "ready", entries: [...shown.entries, ...page.entries], next: page.next, more: "idle" } : { ...now, more: "failed" }
      })
    })
  }

  const items = load.state === "ready" ? timelineOf(load.entries) : []
  return (
    <aside className="details what-it-did" aria-label="What it did">
      <header className="channel-head">
        <h2>What it did · {agentName}</h2>
        <button type="button" className="btn" onClick={onClose} autoFocus>
          Close
        </button>
      </header>
      <div className="steps-scroll">
        {load.state === "loading" && <p className="muted pad">Loading…</p>}
        {load.state === "failed" && <p className="inline-error pad">Could not load what it did.</p>}
        {load.state === "ready" && items.length === 0 && <p className="muted pad">Nothing was recorded for this reply.</p>}
        {items.length > 0 && (
          <ol className="steps">
            {items.map((item) => (
              <Step key={item.key} item={item} />
            ))}
          </ol>
        )}
        {load.state === "ready" && load.next !== null && (
          <div className="pad">
            <button type="button" className="btn" disabled={load.more === "loading"} onClick={loadMore}>
              {load.more === "loading" ? "Loading…" : "Show more steps"}
            </button>
            {load.more === "failed" && <p className="inline-error small">Could not load more.</p>}
          </div>
        )}
      </div>
    </aside>
  )
}
