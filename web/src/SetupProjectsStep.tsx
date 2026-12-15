import { Fragment, useEffect, useRef, useState, type FormEvent } from "react"
import { defaultTicked, foundKey, plural, rowChips, type FoundProject } from "../../src/shared/foundProjects.js"
import { cloneRepo, createSpace, fetchState, startAgent } from "./api.js"
import { setSpaceEmoji } from "./groupApi.js"
import { leadDeskErrorText, jobSentText } from "./leadDesk.js"
import { sendJob } from "./leadDeskApi.js"
import { importAll, importOne, importRows, importText, makesOutside, resumeOn, type ImportChoices, type ImportRow } from "./projectImport.js"
import { ADD_FOLDER_HELP, APPROVAL_TEXT, FOLDER_CHECK_TEXT, leadImportText, liveSources, MAKE_HELP, MORE_TEXT, nameProblem, projectsView, RESUME_TEXT, rowNote, withTyped } from "./projectsView.js"
import { checkFolder, fetchFound, type FolderCheckError } from "./setupApi.js"
import { BackButton, type StepProps } from "./SetupSteps.js"
import { useOnHost } from "./onHost.js"

// A resumed session is the space's first agent, started once; the server checks the folder, the id and the kind again.
const FIRST_AGENT = "main"
const DEPS = {
  clone: cloneRepo,
  create: createSpace,
  setEmoji: setSpaceEmoji,
  spaces: async () => {
    const state = await fetchState()
    return state === null || state === "signed_out" ? null : state.spaces.map(({ id, label }) => ({ id, label }))
  },
  resume: (workspaceId: string, session: { kind: string; id: string }) => startAgent(workspaceId, FIRST_AGENT, session.kind, false, null, true, null, null, null, session.id),
}

interface RowProps {
  project: FoundProject
  ticked: boolean
  name: string
  resume: boolean
  // Made on its own folder: only when the resume box is on.
  outside: boolean
  onToggle: () => void
  onName: (name: string) => void
  onResume: () => void
  now: number
}

function ProjectRow({ project, ticked, name, resume, outside, onToggle, onName, onResume, now }: RowProps) {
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
          {ticked && !taken && project.session !== undefined && (
            <label className="checkbox small resume">
              <input type="checkbox" checked={resume} onChange={onResume} /> {RESUME_TEXT} <span className="muted">(if available)</span>
            </label>
          )}
          {ticked && !taken && outside && <span className="muted small setup-approval">{APPROVAL_TEXT}</span>}
          {problem !== null && <span className="inline-error small">{problem}</span>}
        </span>
        <span className="what muted small">{rowNote(project, outside)}</span>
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

function AddFolder({ onAdded }: { onAdded: (project: FoundProject) => void }) {
  const [open, setOpen] = useState(false)
  const [path, setPath] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<FolderCheckError | null>(null)
  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (busy || path.trim() === "") return
    setBusy(true)
    const result = await checkFolder(path.trim())
    setBusy(false)
    if (!result.ok) return setError(result.error)
    setError(null)
    setPath("")
    setOpen(false)
    onAdded(result.project)
  }
  if (!open) {
    return (
      <p className="small">
        <button type="button" className="link-button" onClick={() => setOpen(true)}>
          Add a folder…
        </button>
      </p>
    )
  }
  return (
    <form className="setup-command" onSubmit={(event) => void submit(event)}>
      <input className="field" value={path} placeholder="~/Work/my-project" aria-label="Folder path" aria-invalid={error !== null} onChange={(event) => setPath(event.target.value)} />
      <button type="submit" className="btn" disabled={busy || path.trim() === ""}>
        {busy ? "Checking…" : "Check"}
      </button>
      <button type="button" className="btn" onClick={() => setOpen(false)}>
        Cancel
      </button>
      <span className="muted small">{ADD_FOLDER_HELP}</span>
      {error !== null && (
        <span className="inline-error small" role="alert">
          {FOLDER_CHECK_TEXT[error]}
        </span>
      )}
    </form>
  )
}

type Handoff = { phase: "idle" } | { phase: "sending" } | { phase: "sent"; note: string } | { phase: "failed"; note: string }

// What the owner already works with: herdr workspaces, tmux sessions, git repos and agent history, offered as spaces.
// Nothing is made until "Make N spaces" (or the lead is asked).
export function ProjectsStep({ onDone, onSkip, onBack }: StepProps) {
  const onHost = useOnHost()
  const [found, setFound] = useState<FoundProject[] | null | "failed">(null)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [notes, setNotes] = useState<string[]>([])
  const [names, setNames] = useState<Map<string, string>>(new Map())
  const [older, setOlder] = useState(false)
  // Resume boxes the owner turned off (they start on), folders added by hand, and the rows made from them.
  const [resumeOff, setResumeOff] = useState<Set<string>>(new Set())
  const [typedRows, setTypedRows] = useState<FoundProject[]>([])
  const [rows, setRows] = useState<ImportRow[] | null>(null)
  const [handoff, setHandoff] = useState<Handoff>({ phase: "idle" })
  const now = useRef(Date.now()).current
  // Set once: a second click can't start a second run, or send the lead a second job.
  const started = useRef(false)
  const handed = useRef(false)

  // Looking through folders and approving one is only for the PC; a device is not even asked.
  useEffect(() => {
    if (!onHost) return
    void fetchFound().then((got) => {
      setFound(got?.projects ?? "failed")
      setNotes(got?.notes ?? [])
      if (got !== null) setTicked(defaultTicked(got.projects, Date.now()))
    })
  }, [onHost])

  const foundList = Array.isArray(found) ? found : []
  const list = [...typedRows, ...foundList]
  const choices: ImportChoices = { names, resumeOff }
  const nameOf = (project: FoundProject): string => names.get(foundKey(project)) ?? project.name
  const picked = list.filter((project) => ticked.has(foundKey(project)) && project.state !== "has_space")
  const bad = picked.some((project) => nameProblem(nameOf(project)) !== null)

  const report = (row: ImportRow): void => setRows((current) => current?.map((r) => (r.key === row.key ? row : r)) ?? current)
  const make = (): void => {
    if (started.current || !Array.isArray(found) || bad) return
    if (picked.length === 0) return onDone()
    started.current = true
    const first = importRows(picked, choices)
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
  const flip = (key: string): void =>
    setResumeOff((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  // A typed folder is ticked at once and follows the same rule as other rows; one already in the list is only ticked.
  const addTyped = (project: FoundProject): void => {
    const added = withTyped(foundList, typedRows, project)
    setTypedRows(added.typed)
    setTicked((current) => new Set(current).add(added.key))
  }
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

  if (found === null && onHost) {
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
            <strong>{!onHost ? "Only on the PC" : found === "failed" ? "Could not look for your projects" : "Nothing to import yet"}</strong>
          </p>
          <p className="muted small">
            {!onHost
              ? "Got6 looks for your projects, and adds folders outside its own, only on the PC. Make other spaces from the Lead page."
              : found === "failed"
              ? "That is fine. Make spaces any time from the Lead page."
              : "Got6 found no herdr workspaces, Orca projects, tmux sessions, git repos in common folders or Claude and Codex history. That is fine. Spaces come later, from the Lead page, when you start work."}
          </p>
          {notes.map((note) => (
            <p key={note} className="muted small" role="status">{note}</p>
          ))}
          {onHost && <AddFolder onAdded={addTyped} />}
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

  const renderRow = (project: FoundProject) => (
    <ProjectRow
      key={foundKey(project)}
      project={project}
      ticked={ticked.has(foundKey(project))}
      name={nameOf(project)}
      resume={resumeOn(project, resumeOff)}
      outside={makesOutside(project, choices)}
      onToggle={() => toggle(foundKey(project))}
      onName={(name) => rename(foundKey(project), name)}
      onResume={() => flip(foundKey(project))}
      now={now}
    />
  )
  const view = projectsView(foundList, older, now)
  const live = liveSources(foundList)
  const hasHerdr = foundList.some((project) => project.source === "herdr" && project.state !== "has_space")
  const count = picked.length
  return (
    <>
      <p className="muted small">
        {live
          ? "Got6 looked at the tools you already use. Tick what you want as spaces and rename any of them. Nothing is made until you press the button. Got6 read only names, folders and git remotes, never your chats."
          : "No herdr or tmux found. Here is what Got6 found in your folders and agent history. Got6 read only names, folders and git remotes, never your chats. Tick the ones you want as spaces."}
      </p>
      {notes.map((note) => (
        <p key={note} className="muted small" role="status">{note}</p>
      ))}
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
      {typedRows.length > 0 && (
        <>
          <p className="setup-group">
            <strong>Added by you</strong> · {plural(typedRows.length, "folder")}
          </p>
          <ul className="setup-list">
            {typedRows.map(renderRow)}
          </ul>
        </>
      )}
      {view.groups.map((group) => (
        <Fragment key={group.source}>
          <p className="setup-group">
            <strong>{group.title.split(" · ")[0]}</strong> · {group.title.split(" · ").slice(1).join(" · ")}
          </p>
          <ul className="setup-list">
            {group.projects.map(renderRow)}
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
      <AddFolder onAdded={addTyped} />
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
