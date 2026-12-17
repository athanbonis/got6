import { useState } from "react"
import type { SpacePlan } from "../../src/shared/leadPlan.js"
import { planSummary, stepRows } from "./progressView.js"

// The lead's plan on the Progress tab: one step per row; a step opens to show why, the estimate and the result.
// The colour "needs" appears only on a step that needs the owner's OK.

const MARK: Record<string, string> = { done: "✓", failed: "!", skipped: "", open: "" }

export function PlanSteps({ plan }: { plan: SpacePlan }) {
  const [open, setOpen] = useState<string | null>(null)
  const rows = stepRows(plan)
  const summary = planSummary(plan)
  return (
    <li className="pg-plan" aria-label="Lead plan">
      <div className="pg-plan-head">
        <span className="pg-lbl">Lead plan</span>
        {summary && <span className="pg-sub">{summary.done} of {summary.total} done</span>}
      </div>
      <ol className="pg-plan-steps">
        {rows.map((row) => {
          const isOpen = open === row.key
          const detail = row.why !== null || row.est !== null || row.result !== null || row.branch !== null || row.href !== null
          return (
            <li key={row.key} className={`pg-ps ${row.state}${row.current ? " cur" : ""}${row.needsOk ? " ok" : ""}`} aria-current={row.current ? "step" : undefined}>
              <span className="pg-ps-dot" aria-hidden="true">
                {row.needsOk ? "?" : MARK[row.state]}
              </span>
              <div className="pg-ps-main">
                <button type="button" className="pg-ps-title" aria-expanded={isOpen} disabled={!detail} onClick={() => setOpen(isOpen ? null : row.key)}>
                  <span className="visually-hidden">{row.state === "open" ? "" : `${row.state === "done" ? "Done" : row.state === "failed" ? "Failed" : "Skipped"}: `}</span>
                  {row.text}
                </button>
                <div className="pg-ps-chips">
                  {row.needsOk && <span className="pg-chip needs">needs your OK</span>}
                  {row.waitingOn !== null && <span className="pg-chip wait">waiting on {row.waitingOn}</span>}
                  {row.est !== null && !isOpen && <span className="pg-chip">{row.est}</span>}
                  {row.state === "skipped" && <span className="pg-chip">skipped</span>}
                  {row.state === "done" && row.result !== null && <span className="pg-chip">{row.result.label}</span>}
                </div>
                {isOpen && (
                  <div className="pg-ps-detail">
                    {row.why !== null && <p><b>Why:</b> {row.why}</p>}
                    {row.est !== null && <p><b>Time:</b> {row.est}</p>}
                    {row.branch !== null && <p><b>Branch:</b> {row.branch}</p>}
                    {row.href !== null && <p><b>PR:</b> <a href={row.href} target="_blank" rel="noreferrer">{row.href.replace(/^.*github\.com\//, "")}</a></p>}
                    {row.result !== null && <p><b>Result:</b> {row.result.url === null ? row.result.label : <a href={row.result.url} target="_blank" rel="noreferrer">{row.result.label}</a>}</p>}
                  </div>
                )}
              </div>
            </li>
          )
        })}
      </ol>
    </li>
  )
}
