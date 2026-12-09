import { useEffect, useMemo, useState } from "react"
import { exportText, filterRows, isLogOutcome, LOG_OUTCOMES, NO_FILTER, sensitiveKinds, type LogFilter, type LogRow, type LogView } from "../../src/shared/decisionLogView.js"
import { askAnswer, exportName, groupByDay, OUTCOME_LABEL, reasonText, spaceOptions, whoOptions } from "./decisionLog.js"
import { fetchDecisionLog } from "./decisionLogApi.js"
import { Dialog } from "./Dialog.js"

// Lead desk, Decisions tab: every space's decisions in one read-only list. Filters, a keyword ask box, export, the line as written.

interface DecisionLogViewProps {
  // Opens already filtered to this space.
  initialSpace: string | null
  onBack: () => void
  onOpenSpace: (workspaceId: string) => void
}

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }))
  const link = document.createElement("a")
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}

function Marks({ row }: { row: LogRow }) {
  return (
    <>
      <span className={`log-pill log-${row.outcome}`}>{OUTCOME_LABEL[row.outcome]}</span>
      {row.archived && <span className="log-pill log-old">archived</span>}
      {row.edited && <span className="log-pill log-edited" title="This line is not as Got6 wrote it.">edited</span>}
    </>
  )
}

function Item({ row, selected, onSelect }: { row: LogRow; selected: boolean; onSelect: () => void }) {
  return (
    <li>
      <button type="button" className={`log-item${selected ? " selected" : ""}`} aria-pressed={selected} onClick={onSelect}>
        <span className="log-q">{row.question || "(no question)"}</span>
        <span className="log-a">{row.answer}</span>
        <span className="log-meta small muted">
          <span>{row.space}</span>
          <span>{row.at?.slice(11) ?? ""}</span>
          <span>{row.who}</span>
          <Marks row={row} />
        </span>
      </button>
    </li>
  )
}

function Detail({ row, onOpenSpace }: { row: LogRow; onOpenSpace: (id: string) => void }) {
  return (
    <section className="log-detail" aria-label="Decision">
      <h3>{row.question || "(no question)"}</h3>
      <p className="log-pills">
        <Marks row={row} />
      </p>
      <dl className="log-kv">
        <dt>Answer</dt>
        <dd>{row.answer || "-"}</dd>
        <dt>Why</dt>
        <dd className={row.reason === "" ? "muted" : ""}>{reasonText(row)}</dd>
        <dt>Who</dt>
        <dd>{row.who || "-"}</dd>
        <dt>When</dt>
        <dd>{row.at ?? "unknown"}</dd>
        <dt>Space</dt>
        <dd>
          {row.archived ? (
            `${row.space} (archived)`
          ) : (
            <button type="button" className="link-button" onClick={() => onOpenSpace(row.spaceId)}>
              {row.space}
            </button>
          )}
        </dd>
        {row.link !== "" && (
          <>
            <dt>Link</dt>
            <dd>{row.link}</dd>
          </>
        )}
        {row.pr !== "" && (
          <>
            <dt>PR</dt>
            <dd>{row.pr}</dd>
          </>
        )}
        {row.commit !== "" && (
          <>
            <dt>Commit</dt>
            <dd>{row.commit}</dd>
          </>
        )}
        {row.msg !== "" && (
          <>
            <dt>Message</dt>
            <dd>{row.msg}</dd>
          </>
        )}
      </dl>
      {row.edited && <p className="small">This line is not as Got6 wrote it: the file was edited outside the app.</p>}
      {row.malformed && <p className="small muted">This line is not in the usual format, so some parts may be missing.</p>}
      <p className="muted small">In the file:</p>
      <pre className="log-raw">{row.raw}</pre>
    </section>
  )
}

function ExportDialog({ rows, view, scope, onClose }: { rows: LogRow[]; view: LogView; scope: string; onClose: () => void }) {
  const [format, setFormat] = useState<"md" | "csv">("md")
  const [sure, setSure] = useState(false)
  const kinds = sensitiveKinds(rows)
  const unreadable = view.warnings.filter((warning) => warning.kind === "unreadable")
  return (
    <Dialog label="Export decisions" size="wide" onClose={onClose}>
      <h2>Export decisions</h2>
      <fieldset className="log-format">
        <legend className="small muted">Format</legend>
        {(["md", "csv"] as const).map((one) => (
          <label key={one}>
            <input type="radio" name="log-format" checked={format === one} onChange={() => setFormat(one)} /> {one === "md" ? "Markdown" : "CSV"}
          </label>
        ))}
      </fieldset>
      <p>
        <strong>{rows.length}</strong> {rows.length === 1 ? "decision" : "decisions"} · {scope}. Archived spaces are included and marked.
      </p>
      {unreadable.length > 0 && <p className="small">{unreadable.length === 1 ? "1 file" : `${unreadable.length} files`} could not be read. The rest is exported with a warning line at the top.</p>}
      <p className="log-sensitive" role="alert">
        {kinds.length > 0 ? `These decisions look like they hold: ${kinds.join(", ")}.` : "Answers can hold names or secrets."} Check the file before you share it.
      </p>
      <label className="small">
        <input type="checkbox" checked={sure} onChange={(event) => setSure(event.target.checked)} /> I know it may hold sensitive text
      </label>
      <p className="decisions-actions">
        <button type="button" className="btn" disabled={!sure || rows.length === 0} onClick={() => { download(exportName(format, new Date()), exportText(rows, unreadable, format)); onClose() }}>
          Export {rows.length}
        </button>{" "}
        <button type="button" className="btn small" onClick={onClose}>
          Cancel
        </button>
      </p>
    </Dialog>
  )
}

export function DecisionLogView({ initialSpace, onBack, onOpenSpace }: DecisionLogViewProps) {
  const [view, setView] = useState<LogView | null | "loading">("loading")
  const [filter, setFilter] = useState<LogFilter>({ ...NO_FILTER, space: initialSpace })
  const [typed, setTyped] = useState("")
  const [asked, setAsked] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const load = (): void => {
    setView("loading")
    void fetchDecisionLog().then(setView)
  }
  useEffect(load, [])
  useEffect(() => setFilter((now) => ({ ...now, space: initialSpace })), [initialSpace])
  const rows = view === "loading" || view === null ? [] : view.rows
  const shown = useMemo(() => filterRows(rows, { ...filter, q: typed.trim().endsWith("?") ? "" : typed }), [rows, filter, typed])
  const answer = useMemo(() => (asked === null ? null : askAnswer(rows, asked)), [rows, asked])
  const open = shown.find((row) => row.id === selected) ?? null
  const set = (change: Partial<LogFilter>): void => setFilter((now) => ({ ...now, ...change }))
  const scope = [filter.space === null ? "all spaces" : (spaceOptions(rows).find((one) => one.id === filter.space)?.label ?? "one space"), filter.outcome ?? "any outcome", filter.who === null ? null : `by ${filter.who}`, filter.from === null && filter.to === null ? null : `${filter.from ?? "start"} to ${filter.to ?? "now"}`, typed.trim() === "" ? null : `words "${typed.trim()}"`].filter((part) => part !== null).join(" · ")
  return (
    <section className="decision-log" aria-label="Decisions log">
      <div className="channel-head decisions-head">
        <button type="button" className="btn small" onClick={onBack}>
          Back
        </button>
        <h2>Decisions log</h2>
        <span className="muted small decisions-order">{view === "loading" || view === null ? "" : `${shown.length} of ${rows.length}`}</span>
        <button type="button" className="btn small" disabled={view === "loading" || view === null} onClick={() => setExporting(true)}>
          Export
        </button>
      </div>
      <div className="log-body">
        <form
          className="log-ask"
          onSubmit={(event) => {
            event.preventDefault()
            setAsked(typed.trim().endsWith("?") ? typed : null)
          }}
        >
          <input type="search" value={typed} placeholder="Search, or ask: why did we do…?" aria-label="Search the decisions" onChange={(event) => { setTyped(event.target.value); setAsked(null) }} />
          <button type="submit" className="btn small" aria-label="Ask">
            Ask
          </button>
        </form>
        <div className="log-filters">
          <select aria-label="Space" value={filter.space ?? ""} onChange={(event) => set({ space: event.target.value === "" ? null : event.target.value })}>
            <option value="">All spaces</option>
            {spaceOptions(rows).map((one) => (
              <option key={one.id} value={one.id}>
                {one.label}
                {one.archived ? " (archived)" : ""} · {one.count}
              </option>
            ))}
          </select>
          <select aria-label="Outcome" value={filter.outcome ?? ""} onChange={(event) => set({ outcome: isLogOutcome(event.target.value) ? event.target.value : null })}>
            <option value="">Any outcome</option>
            {LOG_OUTCOMES.map((one) => (
              <option key={one} value={one}>
                {OUTCOME_LABEL[one]}
              </option>
            ))}
          </select>
          <select aria-label="Who" value={filter.who ?? ""} onChange={(event) => set({ who: event.target.value === "" ? null : event.target.value })}>
            <option value="">Anyone</option>
            {whoOptions(rows).map((one) => (
              <option key={one} value={one}>
                {one}
              </option>
            ))}
          </select>
          <label className="small">
            From <input type="date" value={filter.from ?? ""} onChange={(event) => set({ from: event.target.value === "" ? null : event.target.value })} />
          </label>
          <label className="small">
            To <input type="date" value={filter.to ?? ""} onChange={(event) => set({ to: event.target.value === "" ? null : event.target.value })} />
          </label>
        </div>
        {view === "loading" && <p className="muted">Reading the decisions files...</p>}
        {view === null && (
          <p role="alert">
            Could not read the decisions.{" "}
            <button type="button" className="btn small" onClick={load}>
              Try again
            </button>
          </p>
        )}
        {view !== "loading" && view !== null && view.warnings.length > 0 && (
          <div className="log-warn small" role="status">
            {view.warnings.map((warning) => (
              <p key={warning.text}>{warning.text}</p>
            ))}
            {view.warnings.some((warning) => warning.kind === "unreadable") && (
              <button type="button" className="btn small" onClick={load}>
                Try again
              </button>
            )}
          </div>
        )}
        {answer !== null && (
          <div className="log-answer" aria-live="polite">
            <p>{answer.lead}</p>
            <ul>
              {answer.rows.map((row) => (
                <li key={row.id}>
                  <button type="button" className="link-button" onClick={() => { setSelected(row.id); setTyped(""); setAsked(null) }}>
                    {row.question}
                  </button>{" "}
                  → {row.answer} <span className="muted small">· {row.space} · {row.at?.slice(0, 10) ?? "no date"}</span>
                </li>
              ))}
            </ul>
            <p className="muted small">Matched by words only. Nothing is sent to a model.</p>
          </div>
        )}
        {view !== "loading" && view !== null && rows.length === 0 && (
          <p className="log-empty">
            <strong>No decisions yet</strong>
            <br />
            <span className="muted">Answer a card or let an agent record one. They show up here.</span>
          </p>
        )}
        {rows.length > 0 && shown.length === 0 && <p className="muted">Nothing matches these filters.</p>}
        <div className="log-cols">
          <div className="log-list">
            {groupByDay(shown).map((group) => (
              <div key={group.day}>
                <h3 className="log-day">{group.day}</h3>
                <ul>
                  {group.rows.map((row) => (
                    <Item key={row.id} row={row} selected={row.id === open?.id} onSelect={() => setSelected(row.id)} />
                  ))}
                </ul>
              </div>
            ))}
          </div>
          {open !== null && <Detail row={open} onOpenSpace={onOpenSpace} />}
        </div>
      </div>
      {exporting && view !== "loading" && view !== null && <ExportDialog rows={shown} view={view} scope={scope} onClose={() => setExporting(false)} />}
    </section>
  )
}
