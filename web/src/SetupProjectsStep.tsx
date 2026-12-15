import { Fragment, useEffect, useRef, useState } from "react"
import { defaultTicked, foundKey, rowChips, stateText, type FoundProject } from "../../src/shared/foundProjects.js"
import { cloneRepo, createSpace } from "./api.js"
import { setSpaceEmoji } from "./groupApi.js"
import { leadDeskErrorText, jobSentText } from "./leadDesk.js"
import { sendJob } from "./leadDeskApi.js"
import { importAll, importOne, importRows, importText, type ImportRow } from "./projectImport.js"
import { leadImportText, liveSources, MAKE_HELP, MORE_TEXT, nameProblem, projectsView } from "./projectsView.js"
import { fetchFoundProjects } from "./setupApi.js"
import { BackButton, type StepProps } from "./SetupSteps.js"

const DEPS = { clone: cloneRepo, create: createSpace, setEmoji: setSpaceEmoji }

interface RowProps {
  project: FoundProject
  ticked: boolean
  name: string
  onToggle: () => void
  onName: (name: string) => void
  now: number
}

function ProjectRow({ project, ticked, name, onToggle, onName, now }: RowProps) {
  const taken = project.state === "has_space"
  const problem = ticked && !taken ? nameProblem(name) : null
  return (
    <li>
      <div className={`setup-row setup-project${taken ? " taken" : ""}`}>
        <input type="checkbox" checked={ticked} disabled={taken} onChange={onToggle} aria-label={`Make a space from ${project.name}`} />
        <span className="grow">
          <input className="field name" value={name} disabled={taken} aria-label="Space name" aria-invalid={problem !== null} title={problem ?? undefined} onChange={(event) => onName(event.target.value)} />{" "}
          <span className="muted small path">{project.repo ?? project.folder}</span>
          <span className="setup-chips">
            {rowChips(project, now).map((chip) => (
              <span key={chip.text} className={`setup-chip${chip.strong ? " wt" : ""}`}>
                {chip.text}
              </span>
            ))}
          </span>
          {problem !== null && <span className="inline-error small">{problem}</span>}
        </span>
        <span className="what muted small">{stateText(project)}</span>
      </div>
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

type Handoff = { phase: "idle" } | { phase: "sending" } | { phase: "sent"; note: string } | { phase: "failed"; note: string }

// What the owner already works with: herdr workspaces, tmux sessions, git repos and agent history, offered as spaces.
// Nothing is made until "Make N spaces" (or the lead is asked).
export function ProjectsStep({ onDone, onSkip, onBack }: StepProps) {
  const [found, setFound] = useState<FoundProject[] | null | "failed">(null)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [names, setNames] = useState<Map<string, string>>(new Map())
  const [older, setOlder] = useState(false)
  const [rows, setRows] = useState<ImportRow[] | null>(null)
  const [handoff, setHandoff] = useState<Handoff>({ phase: "idle" })
  const now = useRef(Date.now()).current
  // Set once: a second click can't start a second run, or send the lead a second job.
  const started = useRef(false)
  const handed = useRef(false)

  useEffect(() => {
    void fetchFoundProjects().then((projects) => {
      setFound(projects ?? "failed")
      if (projects !== null) setTicked(defaultTicked(projects, Date.now()))
    })
  }, [])

  const list = Array.isArray(found) ? found : []
  const nameOf = (project: FoundProject): string => names.get(foundKey(project)) ?? project.name
  const picked = list.filter((project) => ticked.has(foundKey(project)) && project.state !== "has_space")
  const bad = picked.some((project) => nameProblem(nameOf(project)) !== null)

  const report = (row: ImportRow): void => setRows((current) => current?.map((r) => (r.key === row.key ? row : r)) ?? current)
  const make = (): void => {
    if (started.current || !Array.isArray(found) || bad) return
    if (picked.length === 0) return onDone()
    started.current = true
    const first = importRows(picked, names)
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
  const rename = (key: string, name: string): void => setNames((current) => new Map(current).set(key, name))
  // The job goes to the lead once; on a failure the owner may try again.
  const askLead = async (): Promise<void> => {
    if (handed.current) return
    handed.current = true
    setHandoff({ phase: "sending" })
    const result = await sendJob(leadImportText(list, names), null)
    if (!result.ok) {
      handed.current = false
      return setHandoff({ phase: "failed", note: leadDeskErrorText(result.error) })
    }
    setHandoff({ phase: "sent", note: jobSentText(result, "The lead") ?? "Sent. The lead makes the spaces and asks you only about unclear ones." })
  }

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

  if (list.length === 0) {
    return (
      <>
        <div className="setup-empty">
          <p>
            <strong>{found === "failed" ? "Could not look for your projects" : "Nothing to import yet"}</strong>
          </p>
          <p className="muted small">
            {found === "failed"
              ? "That is fine. Make spaces any time from the Lead page."
              : "Got6 found no herdr workspaces, tmux sessions, git repos in common folders or Claude and Codex history. That is fine. Spaces come later, from the Lead page, when you start work."}
          </p>
        </div>
        <div className="dialog-actions setup-actions">
          <BackButton onBack={onBack} />
          <button type="button" className="btn send" onClick={onDone}>
            Next
          </button>
          <button type="button" className="btn" onClick={onSkip}>
            Skip
          </button>
        </div>
      </>
    )
  }

  const view = projectsView(list, older, now)
  const live = liveSources(list)
  const hasHerdr = list.some((project) => project.source === "herdr" && project.state !== "has_space")
  const count = picked.length
  return (
    <>
      <p className="muted small">
        {live
          ? "Got6 looked at the tools you already use. Tick what you want as spaces and rename any of them. Nothing is made until you press the button. Got6 read only names, folders and git remotes, never your chats."
          : "No herdr or tmux found. Here is what Got6 found in your folders and agent history. Got6 read only names, folders and git remotes, never your chats. Tick the ones you want as spaces."}
      </p>
      {hasHerdr && (
        <div className="setup-lead-offer">
          <div>
            <strong>Set me up from herdr</strong>
            <p className="muted small">The lead makes a space for each herdr workspace and asks you only about the ones that are unclear.</p>
            {handoff.phase === "sent" && <p className="small" role="status">{handoff.note}</p>}
            {handoff.phase === "failed" && <p className="inline-error small" role="alert">{handoff.note}</p>}
          </div>
          <button type="button" className="btn" disabled={handoff.phase === "sending" || handoff.phase === "sent"} onClick={() => void askLead()}>
            Set me up from herdr
          </button>
        </div>
      )}
      <p className="muted small setup-recent">{older ? "Showing everything found." : "Showing what was active in the last 14 days."}</p>
      {view.groups.map((group) => (
        <Fragment key={group.source}>
          <p className="setup-group">
            <strong>{group.title.split(" · ")[0]}</strong> · {group.title.split(" · ").slice(1).join(" · ")}
          </p>
          <ul className="setup-list">
            {group.projects.map((project) => (
              <ProjectRow key={foundKey(project)} project={project} ticked={ticked.has(foundKey(project))} name={nameOf(project)} onToggle={() => toggle(foundKey(project))} onName={(name) => rename(foundKey(project), name)} now={now} />
            ))}
          </ul>
        </Fragment>
      ))}
      {view.hidden > 0 && (
        <p className="small">
          <button type="button" className="link-button" onClick={() => setOlder(true)}>
            {MORE_TEXT(view.hidden)}
          </button>
        </p>
      )}
      <div className="dialog-actions setup-actions">
        <BackButton onBack={onBack} />
        <span className="muted small setup-make-help">{MAKE_HELP}</span>
        <button type="button" className="btn send" disabled={bad} onClick={make}>
          {count === 0 ? "Next" : `Make ${count} space${count === 1 ? "" : "s"}`}
        </button>
        <button type="button" className="btn" onClick={onSkip}>
          Skip
        </button>
      </div>
    </>
  )
}
