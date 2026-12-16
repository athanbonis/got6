import { useEffect, useState, type ReactNode } from "react"
import { deskSplit } from "./leadDesk.js"
import { PageHead, usePageInStep, type PhoneSpace } from "./PhoneSpace.js"
import type { SpacePage } from "./spacePages.js"

// Asks the desk to show the decision log, for one space or all; n changes on each ask.
export interface LogRequest {
  n: number
  spaceId: string | null
}

interface LeadDeskViewProps {
  channel: ReactNode
  panel: ReactNode
  log: (spaceId: string | null, back: () => void) => ReactNode
  logRequest: LogRequest | null
  onLogShown: () => void
  open: number
  leadName: string
  // Set on a phone, where Decisions and Log are pages.
  phone: PhoneSpace | null
  page: SpacePage | undefined
  spaceLabel: string
}

// Lead desk: the desk chat with Decisions on the right, or as a tab when both don't fit. The decision log takes the place of both.
export function LeadDeskView({ channel, panel, log, logRequest, onLogShown, open, leadName, phone, page, spaceLabel }: LeadDeskViewProps) {
  const [split, setSplit] = useState(() => deskSplit(window.innerWidth))
  const [tab, setTab] = useState<"chat" | "decisions" | "log">("chat")
  const [logSpace, setLogSpace] = useState<string | null>(null)
  useEffect(() => {
    const onResize = (): void => setSplit(deskSplit(window.innerWidth))
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [])
  useEffect(() => {
    if (logRequest === null) return
    setLogSpace(logRequest.spaceId)
    setTab("log")
    // Taken: leaving the desk and coming back does not open the log again.
    onLogShown()
  }, [logRequest, onLogShown])
  usePageInStep(phone, page, tab === "chat" ? undefined : tab, (next) => setTab(next === "decisions" || next === "log" ? next : "chat"))
  const back = (): void => setTab("chat")
  if (phone !== null) {
    if (page !== "decisions" && page !== "log") return channel
    return (
      <main className="lead-desk tabs level-page" aria-label={page === "log" ? "Log" : "Decisions"}>
        <PageHead title={page === "log" ? "Log" : "Decisions"} space={{ label: spaceLabel }} onBack={phone.onBack} />
        {page === "log" ? log(logSpace, phone.onBack) : panel}
      </main>
    )
  }
  if (split) {
    if (tab === "log") return <div className="lead-desk tabs">{log(logSpace, back)}</div>
    return (
      <div className="lead-desk split">
        {channel}
        {panel}
      </div>
    )
  }
  return (
    <div className="lead-desk tabs">
      <div className="lead-desk-tabs" role="tablist" aria-label="Lead desk">
        <button type="button" role="tab" aria-selected={tab === "chat"} className="lead-desk-tab" onClick={() => setTab("chat")}>
          Chat with {leadName}
        </button>
        <button type="button" role="tab" aria-selected={tab === "decisions"} className="lead-desk-tab" onClick={() => setTab("decisions")}>
          Decisions {open > 0 && <span className="badge decisions-badge">{open}</span>}
        </button>
        <button type="button" role="tab" aria-selected={tab === "log"} className="lead-desk-tab" onClick={() => setTab("log")}>
          Log
        </button>
      </div>
      {tab === "chat" ? channel : tab === "decisions" ? panel : log(logSpace, back)}
    </div>
  )
}
