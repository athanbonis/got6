import { useCallback, useEffect, useState } from "react"
import type { GateViewData } from "../../src/shared/prCard.js"
import type { Agent } from "../../src/shared/types.js"
import { ChangesPanel } from "./ChangesPanel.js"
import { Dialog } from "./Dialog.js"
import { askGate, fetchGate, gateErrorText } from "./gateApi.js"
import { headerView, layoutDiagram, openNote, rowView } from "./gatePanel.js"

// The inline diagram: changed files grouped by folder, drawn from the diff alone.
function Diagram({ groups }: { groups: GateViewData["card"]["diagram"] }) {
  const layout = layoutDiagram(groups)
  return (
    <div className="gate-diagram">
      <svg role="img" aria-label="Changed files by folder" viewBox={`0 0 ${layout.width} ${layout.height}`}>
        {layout.groups.map((group, index) => (
          <g key={group.name}>
            {index > 0 && <path className="dg-div" d={`M0 ${group.y}H${layout.width}`} />}
            <text className="dg-h" x="2" y={group.y + 24}>
              {group.name.toUpperCase()}
            </text>
            {group.files.map((file) => (
              <g key={`${file.x}-${file.y}`}>
                <rect className={`dg-box ${file.status}`} x={file.x} y={file.y} width={file.w} height={layout.boxH} rx="6" />
                <text className="dg-t" x={file.x + file.w / 2} y={file.y + 16} textAnchor="middle">
                  {file.name}
                </text>
              </g>
            ))}
            {group.more !== null && (
              <text className="dg-s" x={group.more.x + 4} y={group.more.y + 16}>
                {group.more.text}
              </text>
            )}
          </g>
        ))}
      </svg>
      <p className="gate-legend">
        <span className="gate-key added" /> new <span className="gate-key modified" /> changed <span className="gate-key deleted" /> deleted <span className="gate-key renamed" /> renamed
      </p>
    </div>
  )
}

// The PR card: what each check found and who ran it. The owner runs the missing checks; opening a PR stays on the Lead desk.
export function PrCardDialog({ agent, onClose }: { agent: Agent; onClose: () => void }) {
  const [view, setView] = useState<GateViewData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [epoch, setEpoch] = useState(0)
  const [diff, setDiff] = useState(false)

  useEffect(() => {
    let live = true
    void fetchGate(agent.paneId).then((result) => {
      if (!live) return
      setError(result.ok ? null : gateErrorText(result.error))
      if (result.ok) setView(result.view)
    })
    return () => {
      live = false
    }
  }, [agent.paneId, epoch])

  const run = useCallback(async () => {
    setBusy(true)
    const failed = await askGate(agent.paneId, agent.name)
    setBusy(false)
    setError(failed === null ? null : gateErrorText(failed))
    setEpoch((count) => count + 1)
  }, [agent.paneId, agent.name])

  const card = view?.card ?? null
  const head = card === null ? null : headerView(card)
  const rows = card === null ? [] : card.lines.map(rowView)
  const note = openNote(rows)
  if (diff) return <ChangesPanel agent={agent} onClose={() => setDiff(false)} />
  return (
    <Dialog label={`PR checks for ${agent.name}`} size="large" onClose={onClose}>
      <div className="gate-panel">
      <header className="dialog-head">
        <h2 className="truncate">PR checks · {agent.name}</h2>
        <button type="button" className="btn" onClick={onClose} autoFocus>
          Close
        </button>
      </header>
      {error !== null && (
        <p className="inline-error small" role="alert">
          {error}
        </p>
      )}
      {card === null && error === null && <p className="muted small">Loading…</p>}
      {card !== null && head !== null && view !== null && (
        <>
          <div className={`gate-status ${head.tone}`}>
            <span className={`gate-ic ${head.tone}`} aria-hidden="true">
              {head.tone === "ok" ? "✓" : head.tone === "bad" ? "×" : head.tone === "warn" ? "!" : "↻"}
            </span>
            <div className="gate-status-text">
              <strong>{head.title}</strong>
              <span className="muted small">{head.size}</span>
            </div>
            {head.health !== null && <span className={`gate-hb${head.health.loud ? " warn" : ""}`}>Health {head.health.text}</span>}
            <span className="gate-badge">{head.gate}</span>
          </div>
          <div className="gate-rows">
            {rows.map((row) => (
              <div key={row.key} className={`gate-row ${row.tone}`}>
                <span className={`gate-ic ${row.tone}`} aria-hidden="true">
                  {row.icon}
                </span>
                <span className="gate-label">{row.label}</span>
                <span className={`gate-pill ${row.tone}`}>{row.pill}</span>
                <span className="gate-reason muted small">{row.reason}</span>
                {row.source !== "" && <span className="gate-src">{row.source}</span>}
              </div>
            ))}
          </div>
          {note !== null && <p className="muted small gate-note">{note}</p>}
          {card.diagram.length > 0 && (
            <>
              <p className="gate-lbl">Changed files</p>
              <Diagram groups={card.diagram} />
            </>
          )}
          {card.assumptions.length > 0 && (
            <>
              <div className="gate-assume small">
                <strong>Assumed</strong>
                <ul>
                  {card.assumptions.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
            </>
          )}
          <p className="muted small">{view.pending.length > 0 ? `Asking ${agent.name} for the rest: ${card.tokens.toLowerCase()}.` : "Nothing more to ask."}</p>
          <div className="changes-actions">
            <button type="button" className="btn" onClick={() => void run()} disabled={busy || view.pending.length === 0}>
              {busy ? "Asking…" : "Run the checks"}
            </button>
            <button type="button" className="btn" onClick={() => setDiff(true)}>
              See diff
            </button>
          </div>
          <p className="muted small">Open PR and Ask for changes arrive on the Lead desk when the checks are back.</p>
        </>
      )}
      </div>
    </Dialog>
  )
}
