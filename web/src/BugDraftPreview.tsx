import { useEffect, useState } from "react"
import { bugDraftOf, type CardAction } from "../../src/shared/cardActions.js"
import { fetchDraft } from "./bugReportApi.js"
import type { PreviewView } from "./bugReportText.js"

// The redacted report a card would file, shown before the owner picks "File bug report".
export function BugDraftPreview({ actions }: { actions: readonly (CardAction | null)[] | undefined }) {
  const draft = bugDraftOf(actions)
  const [view, setView] = useState<PreviewView | null | "loading">("loading")
  useEffect(() => {
    if (draft === null) return
    let live = true
    setView("loading")
    void fetchDraft(draft).then((found) => {
      if (live) setView(found)
    })
    return () => {
      live = false
    }
  }, [draft])
  if (draft === null) return null
  if (view === "loading") return <p className="muted small">Loading the report…</p>
  if (view === null) return <p className="muted small">The report is no longer kept; ask the lead to draft it again.</p>
  return (
    <details className="small">
      <summary>
        Report for {view.repo}: {view.title}
      </summary>
      <pre className="bug-preview" tabIndex={0} aria-label="Report text">
        {view.body}
      </pre>
    </details>
  )
}
