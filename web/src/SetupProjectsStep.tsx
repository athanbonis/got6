import { useEffect, useRef, useState } from "react"
import { agoText, defaultTicked, foundKey, stateText, type FoundProject } from "../../src/shared/foundProjects.js"
import { cloneRepo, createSpace } from "./api.js"
import { setSpaceEmoji } from "./groupApi.js"
import { importAll, importOne, importRows, importText, type ImportRow } from "./projectImport.js"
import { fetchFoundProjects } from "./setupApi.js"
import { BackButton, type StepProps } from "./SetupSteps.js"

// Rows shown before "Show more".
const FIRST_ROWS = 8
const DEPS = { clone: cloneRepo, create: createSpace, setEmoji: setSpaceEmoji }

function ProjectRow({ project, ticked, onToggle, now }: { project: FoundProject; ticked: boolean; onToggle: () => void; now: number }) {
  const taken = project.state === "has_space"
  return (
    <li>
      <label className={`setup-row setup-project${taken ? " taken" : ""}`}>
        <input type="checkbox" checked={ticked} disabled={taken} onChange={onToggle} />
        <span className="grow">
          <strong>{project.name}</strong> <span className="muted small">{project.repo ?? project.folder}</span>
          <span className="setup-chips">
            {project.seen.map((seen) => (
              <span key={seen.agent} className="setup-chip">
                {seen.agent} · {agoText(seen.lastUsed, now)}
              </span>
            ))}
            {project.notes.map((note) => (
              <span key={note} className="setup-chip">
                {note}
              </span>
            ))}
          </span>
        </span>
        <span className="what muted small">{stateText(project)}</span>
      </label>
    </li>
  )
}

function ImportList({ rows, onRetry }: { rows: ImportRow[]; onRetry: (row: ImportRow) => void }) {
  return (
    <ul className="setup-list" aria-live="polite">
      {rows.map((row) => (
        <li key={row.key} className="setup-row">
          {row.status === "done" || row.status === "failed" ? (
            <span className={`setup-mark ${row.status === "done" ? "ok" : "missing"}`} aria-hidden="true">
              {row.status === "done" ? "✓" : "✕"}
            </span>
          ) : (
            <span className="setup-spinner" aria-hidden="true" />
          )}
          <span className="setup-line">
            {row.name} <span className={row.status === "failed" ? "inline-error small" : "muted small"}>{importText(row)}</span>
          </span>
          {row.status === "failed" && (
            <button type="button" className="btn small" onClick={() => onRetry(row)}>
              Retry
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}

// Folders the owner already worked in with an agent, offered as spaces. Nothing is made until "Make N spaces".
export function ProjectsStep({ onDone, onSkip, onBack }: StepProps) {
  const [found, setFound] = useState<FoundProject[] | null | "failed">(null)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [all, setAll] = useState(false)
  const [rows, setRows] = useState<ImportRow[] | null>(null)
  const now = useRef(Date.now()).current
  // Set once: a second click can't start a second run.
  const started = useRef(false)

  useEffect(() => {
    void fetchFoundProjects().then((projects) => {
      setFound(projects ?? "failed")
      if (projects !== null) setTicked(defaultTicked(projects, Date.now()))
    })
  }, [])

  const report = (row: ImportRow): void => setRows((current) => current?.map((r) => (r.key === row.key ? row : r)) ?? current)
  const make = (): void => {
    if (started.current || !Array.isArray(found)) return
    const picked = found.filter((project) => ticked.has(foundKey(project)) && project.state !== "has_space")
    if (picked.length === 0) return onDone()
    started.current = true
    const first = importRows(picked)
    setRows(first)
    void importAll(first, DEPS, report)
  }
  const retry = (row: ImportRow): void => void importOne({ ...row, status: "waiting", error: null }, DEPS, report)
  const toggle = (key: string): void =>
    setTicked((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  if (rows !== null) {
    const busy = rows.some((row) => row.status !== "done" && row.status !== "failed")
    return (
      <>
        <ImportList rows={rows} onRetry={retry} />
        <p className="muted small">{busy ? "You can go on; each space shows on the Lead page when it is made." : "Done. Your spaces are on the Lead page."}</p>
        <div className="dialog-actions setup-actions">
          <button type="button" className="btn send" onClick={onDone}>
            Next
          </button>
        </div>
      </>
    )
  }

  if (found === null) {
    return (
      <p className="muted small setup-waiting">
        <span className="setup-spinner" aria-hidden="true" />
        Looking for your projects…
      </p>
    )
  }

  const list = found === "failed" ? [] : found
  const shown = all ? list : list.slice(0, FIRST_ROWS)
  const repos = shown.filter((project) => project.repo !== null)
  const plain = shown.filter((project) => project.repo === null)
  const count = list.filter((project) => ticked.has(foundKey(project)) && project.state !== "has_space").length
  return (
    <>
      <p className="muted small">
        {list.length === 0
          ? found === "failed"
            ? "Could not look for your projects. Make spaces any time from the Lead page."
            : "No folders from Claude Code or Codex in the last 90 days. Make spaces any time from the Lead page."
          : "Folders you worked in with Claude Code or Codex in the last 90 days. Got6 read only folder names and git remotes, never your chats. Tick the ones you want as spaces."}
      </p>
      {repos.length > 0 && (
        <>
          <p className="setup-group">GitHub repos · Got6 clones each into its own folder</p>
          <ul className="setup-list">
            {repos.map((project) => (
              <ProjectRow key={foundKey(project)} project={project} ticked={ticked.has(foundKey(project))} onToggle={() => toggle(foundKey(project))} now={now} />
            ))}
          </ul>
        </>
      )}
      {plain.length > 0 && (
        <>
          <p className="setup-group">No GitHub repo</p>
          <ul className="setup-list">
            {plain.map((project) => (
              <ProjectRow key={foundKey(project)} project={project} ticked={ticked.has(foundKey(project))} onToggle={() => toggle(foundKey(project))} now={now} />
            ))}
          </ul>
        </>
      )}
      {!all && list.length > FIRST_ROWS && (
        <p className="small">
          <button type="button" className="link-button" onClick={() => setAll(true)}>
            Show {list.length - FIRST_ROWS} more
          </button>
        </p>
      )}
      <div className="dialog-actions setup-actions">
        <BackButton onBack={onBack} />
        <button type="button" className="btn send" onClick={make}>
          {count === 0 ? "Next" : `Make ${count} space${count === 1 ? "" : "s"}`}
        </button>
        <button type="button" className="btn" onClick={onSkip}>
          Skip
        </button>
      </div>
    </>
  )
}
