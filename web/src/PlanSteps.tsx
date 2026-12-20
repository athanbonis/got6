import { useState } from "react"
import type { SpacePlan } from "../../src/shared/leadPlan.js"
import { planAction } from "./leadDeskApi.js"
import { isOpen as openNow, stepKey, stepOpensAtFirst, type OpenChoices } from "./progressOpen.js"
import { planErrorText, planSummary, stepRows, whyText } from "./progressView.js"

// The lead's plan on the Progress tab: one step per row; a step opens to show why, the estimate and the result.
// The colour "needs" appears only on a step that needs the owner's OK. The step in hand, a failed one and one that
// needs the OK start open (progressOpen.ts).

const MARK: Record<string, string> = { done: "✓", failed: "!", skipped: "", open: "" }

interface PlanStepsProps {
  spaceId: string
  plan: SpacePlan
  disabled: boolean
  // The plan changed on the server: load it again.
  onChanged: () => void
  // "Ask why": the words go in the box to the lead.
  onAskLead?: (text: string) => void
  // Steps opened or closed by hand, kept by the Progress tab.
  choices: OpenChoices
  onToggle: (key: string, atFirst: boolean) => void
}

export function PlanSteps({ spaceId, plan, disabled, onChanged, onAskLead, choices, onToggle }: PlanStepsProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // One action at a time; a refusal says why and the plan is loaded again.
  const act = async (action: "approve" | "skip" | "unskip" | "up" | "down", text: string): Promise<void> => {
    setBusy(true)
    setError(null)
    const result = await planAction(spaceId, action, text)
    if (!result.ok) setError(planErrorText(result.error))
    setBusy(false)
    onChanged()
  }
  const off = disabled || busy
  const rows = stepRows(plan)
  const summary = planSummary(plan)
  return (
    <li className="pg-plan" aria-label="Lead plan">
      <div className="pg-plan-head">
        <span className="pg-lbl">Lead plan</span>
        {summary && <span className="pg-sub">{summary.done} of {summary.total} done</span>}
      </div>
      {error !== null && (
        <p className="pg-fine pg-plan-error" role="alert">
          {error}
        </p>
      )}
      <ol className="pg-plan-steps">
        {rows.map((row) => {
          const key = stepKey(row.text)
          const atFirst = stepOpensAtFirst(row)
          const isOpen = openNow(choices, key, atFirst)
          return (
            <li key={row.key} className={`pg-ps ${row.state}${row.current ? " cur" : ""}${row.needsOk ? " ok" : ""}`} aria-current={row.current ? "step" : undefined}>
              <span className="pg-ps-dot" aria-hidden="true">
                {row.needsOk ? "?" : MARK[row.state]}
              </span>
              <div className="pg-ps-main">
                <button type="button" className="pg-ps-title" aria-expanded={isOpen} onClick={() => onToggle(key, atFirst)}>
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
                {row.needsOk && (
                  <div className="pg-ps-gate">
                    {row.why !== null && <p>{row.why}</p>}
                    <div className="pg-ps-btns">
                      <button type="button" className="pg-btn primary" disabled={off} onClick={() => void act("approve", row.text)}>
                        Approve
                      </button>
                      <button type="button" className="pg-btn" disabled={off} onClick={() => void act("skip", row.text)}>
                        Not now
                      </button>
                    </div>
                  </div>
                )}
                {isOpen && (
                  <div className="pg-ps-detail">
                    {row.why !== null && !row.needsOk && <p><b>Why:</b> {row.why}</p>}
                    {row.est !== null && <p><b>Time:</b> {row.est}</p>}
                    {row.branch !== null && <p><b>Branch:</b> {row.branch}</p>}
                    {row.href !== null && <p><b>PR:</b> <a href={row.href} target="_blank" rel="noreferrer">{row.href.replace(/^.*github\.com\//, "")}</a></p>}
                    {row.result !== null && <p><b>Result:</b> {row.result.url === null ? row.result.label : <a href={row.result.url} target="_blank" rel="noreferrer">{row.result.label}</a>}</p>}
                    <div className="pg-ps-btns">
                      {onAskLead && (
                        <button type="button" className="pg-btn" onClick={() => onAskLead(whyText(row.text))}>
                          Ask why
                        </button>
                      )}
                      {row.state === "open" && !row.needsOk && (
                        <button type="button" className="pg-btn" disabled={off} onClick={() => void act("skip", row.text)}>
                          Skip
                        </button>
                      )}
                      {row.state === "skipped" && (
                        <button type="button" className="pg-btn" disabled={off} onClick={() => void act("unskip", row.text)}>
                          Unskip
                        </button>
                      )}
                      <button type="button" className="pg-btn pg-move" aria-label={`Move ${row.text} up`} disabled={off || !row.canUp} onClick={() => void act("up", row.text)}>
                        ▲
                      </button>
                      <button type="button" className="pg-btn pg-move" aria-label={`Move ${row.text} down`} disabled={off || !row.canDown} onClick={() => void act("down", row.text)}>
                        ▼
                      </button>
                    </div>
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
