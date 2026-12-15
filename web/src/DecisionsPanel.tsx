import { useState } from "react"
import { confirmText } from "../../src/shared/cardActions.js"
import { chosenText, MAX_ANSWER_TEXT, type Decision, type LeadDeskView } from "../../src/shared/leadDesk.js"
import type { Agent } from "../../src/shared/types.js"
import { appliedText, canSendToLead, closedText, decisionWhere, deliveryText, leadDeskErrorText, leadStateText, openCount, PRIORITY_LABELS, panelListed, raisedText, splitDecisions } from "./leadDesk.js"
import { pauseLead } from "./leadDeskApi.js"
import { useDecisionAnswer } from "./useDecisionAnswer.js"
import { BugDraftPreview } from "./BugDraftPreview.js"
import { HeldJobs } from "./HeldJobs.js"
import { DoneFeed } from "./DoneFeed.js"
import { Chips } from "./ExtensionPanels.js"
import { panelLink } from "./extensions.js"

// Lead desk: the Decisions list. An answer goes to the agent the card names, as the owner's words, and the lead is told.

interface DecisionsPanelProps {
  view: LeadDeskView
  lead: Agent | undefined
  engineUp: boolean
  onOpenSpace: (workspaceId: string) => void
  onStart: () => void
  starting: boolean
  onChanged: () => void
  // The deck above the box shows the open cards, so the list is history only.
  deckShown?: boolean
  // Opens the decision log.
  onOpenLog?: () => void
}

function DecisionCard({ decision, leadName, engineUp, onOpenSpace, onChanged }: { decision: Decision; leadName: string; engineUp: boolean; onOpenSpace: (workspaceId: string) => void; onChanged: () => void }) {
  const where = decisionWhere(decision)
  const answered = decision.answer
  const closed = decision.closed !== undefined
  const link = panelLink(decision.link?.url ?? null)
  const { busy, error, typed, setTyped, choose, sendTyped, dismiss, toLead, confirming, sure, confirm, cancelConfirm } = useDecisionAnswer(decision, onChanged)
  const raised = raisedText(decision)
  const delivery = deliveryText(decision)
  const applied = appliedText(decision)
  return (
    <li className={`decision decision-${decision.priority}${answered || closed ? " answered" : ""}`}>
      <p className="decision-meta small">
        <span className={`decision-priority priority-${decision.priority}`}>{PRIORITY_LABELS[decision.priority]}</span>
        {raised !== null && <span className="decision-raised">{raised}</span>}
        {where !== "" && <span className="muted">{where}</span>}
        {decision.about.workspaceId !== null && (
          <button type="button" className="link small" onClick={() => onOpenSpace(decision.about.workspaceId ?? "")}>
            Open space
          </button>
        )}
      </p>
      <h3 className="decision-title">{decision.title}</h3>
      {(decision.chips !== undefined || link !== null) && (
        <p className="decision-evidence small">
          {decision.chips !== undefined && <Chips chips={decision.chips} />}
          {link !== null && (
            <a className="ext-ref" href={link} target="_blank" rel="noopener noreferrer">
              {decision.link?.label}
            </a>
          )}
        </p>
      )}
      {!answered && !closed && <BugDraftPreview actions={decision.actions} />}
      {closed ? (
        <>
          <p className="small">{closedText(decision, leadName)}</p>
          {delivery !== null && <p className="small decision-delivery">{delivery}</p>}
        </>
      ) : answered ? (
        <>
          <p className="small">
            {answered.option === null ? "You answered: " : "Decided: "}
            <strong className="decision-chosen">{chosenText(decision)}</strong>
            {answered.option !== null && answered.option === decision.pick ? ` (${leadName}'s pick)` : ""}
          </p>
          {delivery !== null && (
            <p className="small decision-delivery">
              {delivery}
              {canSendToLead(decision) && (
                <>
                  {" "}
                  <button type="button" className="link small" disabled={busy || !engineUp} onClick={() => void toLead()}>
                    Send to lead instead
                  </button>
                </>
              )}
            </p>
          )}
        </>
      ) : (
        <div className="decision-options" role="group" aria-label={decision.title}>
          {decision.options.length === 0 && (
            <form
              className="decision-typed"
              onSubmit={(event) => {
                event.preventDefault()
                void sendTyped()
              }}
            >
              <textarea className="small" rows={3} maxLength={MAX_ANSWER_TEXT} value={typed} placeholder="Type your answer" aria-label="Your answer" onChange={(event) => setTyped(event.target.value)} />
              <button type="submit" className="btn" disabled={busy || !engineUp || typed.trim() === ""}>
                Send
              </button>
            </form>
          )}
          {decision.options.map((option, index) => (
            <span key={option} className="decision-option">
              {index === decision.pick && <span className="decision-pick small">{leadName}'s pick</span>}
              <button type="button" className={`btn${index === decision.pick ? " decision-picked" : ""}${confirming === index ? " confirming" : ""}`} disabled={busy || !engineUp} onClick={() => choose(index)}>
                {option}
              </button>
            </span>
          ))}
          <button type="button" className="link small decision-dismiss" disabled={busy || !engineUp} onClick={() => void dismiss()} title={decision.raisedBy ? "Close it without choosing; the lead and the agent are told" : "Close it without choosing; only the lead is told"}>
            Dismiss
          </button>
          {confirming !== null && sure !== null && (
            <p className="small decision-confirm confirm-box" role="alert">
              <b>Not done yet.</b> {confirmText(sure)}{" "}
              <button type="button" className="btn small send" autoFocus disabled={busy || !engineUp} onClick={confirm}>
                Yes
              </button>{" "}
              <button type="button" className="link small" onClick={cancelConfirm}>
                No
              </button>
            </p>
          )}
        </div>
      )}
      {applied !== null && <p className="small decision-applied">{applied}</p>}
      {decision.why !== "" && (
        <p className="small">
          <strong>Why:</strong> {decision.why}
        </p>
      )}
      {decision.leadWhy !== undefined && (
        <p className="small">
          <strong>{leadName}:</strong> {decision.leadWhy}
        </p>
      )}
      {decision.assumed.length > 0 && (
        <div className="decision-assumed small">
          <p className="side-heading">What I assumed</p>
          <ul>
            {decision.assumed.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      )}
      {error !== null && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </li>
  )
}

export function DecisionsPanel({ view, lead, engineUp, onOpenSpace, onStart, starting, onChanged, deckShown = false, onOpenLog }: DecisionsPanelProps) {
  const [error, setError] = useState<string | null>(null)
  const leadName = lead?.name ?? "The lead"
  const open = openCount(view)
  const split = splitDecisions(view.decisions)
  const listed = panelListed(split.listed, deckShown)
  const closed = split.closed
  const card = (decision: Decision) => <DecisionCard key={decision.id} decision={decision} leadName={leadName} engineUp={engineUp} onOpenSpace={onOpenSpace} onChanged={onChanged} />
  const togglePause = async (): Promise<void> => {
    setError(null)
    const result = await pauseLead(!view.paused)
    if (!result.ok) setError(leadDeskErrorText(result.error, result.device))
    onChanged()
  }
  return (
    <aside className="decisions" aria-label="Decisions">
      <div className="channel-head decisions-head">
        <h2>Decisions</h2>
        {open > 0 && <span className="badge decisions-badge">{open}</span>}
        <span className="muted small decisions-order">Blocking first, then oldest</span>
        {onOpenLog && (
          <button type="button" className="btn small" onClick={onOpenLog}>
            Decision log
          </button>
        )}
      </div>
      <div className="decisions-scroll">
        <section className="decision decisions-about small">
          <p>
            <strong>Can:</strong> read status and replies, put cards here, send tasks and review requests (shown in their chat), start up to 6 agents of its own, end idle agents, keeping worktrees with work (at most 20 sends per agent per 10 minutes; 60 in all pauses it).
          </p>
          <p>
            <strong>Never:</strong> agents you mark "mine" (it reads them only), Auto-mode agents in spaces that opt out (Settings), Allow / Deny, merges.
          </p>
          <p className="muted">{leadStateText(view, lead)}</p>
          <HeldJobs view={view} lead={lead} engineUp={engineUp} starting={starting} onStart={onStart} onChanged={onChanged} />
          <p className="decisions-actions">
            {lead ? (
              <button type="button" className="link small" disabled={!engineUp} onClick={() => void togglePause()}>
                {view.paused ? `Resume ${leadName}` : `Pause ${leadName}`}
              </button>
            ) : (
              <button type="button" className="btn small" disabled={!engineUp || starting} onClick={onStart}>
                {starting ? "Starting…" : "Start the lead"}
              </button>
            )}
          </p>
          {error !== null && (
            <p className="inline-error" role="alert">
              {error}
            </p>
          )}
        </section>
        {listed.length === 0 ? <p className="muted small pad">{deckShown ? "No answered decisions yet." : "No cards yet. The lead and agents put decisions here."}</p> : <ul className="decision-list">{listed.map(card)}</ul>}
        <DoneFeed onOpenSpace={onOpenSpace} />
        {closed.length > 0 && (
          <details className="decisions-closed">
            <summary className="small">Closed ({closed.length})</summary>
            <ul className="decision-list">{closed.map(card)}</ul>
          </details>
        )}
      </div>
    </aside>
  )
}
