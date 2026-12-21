import { useEffect, useId, useRef, useState, type FormEvent } from "react"
import { foundKey, type FoundProject } from "../../src/shared/foundProjects.js"
import { importLine, importText, makesOutside, resumeOn, type ImportRow } from "./projectImport.js"
import { ADD_FOLDER_HELP, approvalText, emptyTitle, FOLDER_CHECK_TEXT, moreLabel, nameProblem, rowFacts } from "./projectsView.js"
import { statusRows } from "./sourceStatus.js"
import { checkFolder, type FolderCheckError } from "./setupApi.js"
import { SetupIcon, Spinner } from "./SetupParts.js"
import { ToolMark } from "./ToolMark.js"
import type { MarkId } from "./toolMarks.js"
import type { SetupProjects as Projects } from "./useSetupProjects.js"

const SOURCE_MARK: Partial<Record<FoundProject["source"], MarkId>> = { herdr: "herdr", orca: "orca", tmux: "tmux", git: "git" }

function ProjectRow({ project, projects, dark }: { project: FoundProject; projects: Projects; dark: boolean }) {
  const id = useId()
  const key = foundKey(project)
  const taken = project.state === "has_space"
  const open = projects.open.has(key)
  const ticked = projects.ticked.has(key) && !taken
  const name = projects.nameOf(project)
  const shownName = name.trim() === "" ? "Needs a name" : name
  const resume = resumeOn(project, projects.choices.resumeOff)
  const facts = rowFacts(project, makesOutside(project, projects.choices), projects.now)
  const problem = ticked ? nameProblem(name) : null
  const mark = SOURCE_MARK[project.source]
  return (
    <li className={`setup-project${taken ? " taken" : ""}`} data-key={key}>
      <div className="setup-project-line">
        <label className="setup-tick">
          <input type="checkbox" checked={ticked} disabled={taken} onChange={() => projects.toggle(key)} />
          <b>{shownName}</b>
        </label>
        <span className="muted small setup-where">{taken ? "has a project" : (project.repo ?? project.folder)}</span>
        <button type="button" className="setup-open" aria-expanded={open} aria-controls={`${id}-d`} aria-label={`Details of ${shownName}`} onClick={() => projects.setOpen([key], !open)}>
          <SetupIcon name="chevron" className="setup-chev" />
        </button>
      </div>
      {problem !== null && <p className="inline-error setup-name-error" id={`${id}-e`}>{problem}</p>}
      <div className="setup-details" id={`${id}-d`} hidden={!open}>
        {!taken && (
          <div className="setup-fact">
            <label className="setup-key" htmlFor={`${id}-n`}>
              Project name
            </label>
            <div>
              <input className="field setup-name" id={`${id}-n`} value={name} aria-invalid={problem !== null} aria-describedby={problem === null ? undefined : `${id}-e`} onChange={(event) => projects.rename(key, event.target.value)} />
            </div>
          </div>
        )}
        <div className="setup-fact">
          <span className="setup-key">Found in</span>
          <div>
            <span className="setup-source">
              {mark === undefined ? <SetupIcon name="history" /> : <ToolMark id={mark} dark={dark} size={18} />}
              {facts.source}
            </span>
            {facts.found.map((fact) => (
              <span key={fact} className="muted">
                {" "}
                · {fact}
              </span>
            ))}
          </div>
        </div>
        {facts.fold !== null && (
          <div className="setup-fact">
            <span className="setup-key">{facts.fold.label}</span>
            <div>{facts.fold.count}</div>
          </div>
        )}
        {facts.lastSession !== null && (
          <div className="setup-fact">
            <span className="setup-key">Last session</span>
            <div>
              {facts.lastSession}
              {facts.resume !== null && (
                <label className="setup-resume">
                  <input type="checkbox" checked={resume} aria-label={`${facts.resume} in ${shownName}`} onChange={() => projects.flipResume(key)} />
                  <span>{facts.resume}</span>
                </label>
              )}
              {facts.resume !== null && resume && <p className="muted small">{approvalText(project)}</p>}
            </div>
          </div>
        )}
        {facts.makes !== null && (
          <div className="setup-fact">
            <span className="setup-key">Makes</span>
            <div>{facts.makes}</div>
          </div>
        )}
      </div>
    </li>
  )
}

function AddFolder({ onAdded, onClose }: { onAdded: (project: FoundProject) => void; onClose: () => void }) {
  const [path, setPath] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<FolderCheckError | null>(null)
  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (busy || path.trim() === "") return
    setBusy(true)
    setError(null)
    const result = await checkFolder(path.trim())
    setBusy(false)
    if (result.ok) onAdded(result.project)
    else setError(result.error)
  }
  return (
    <form className="setup-add" onSubmit={(event) => void submit(event)}>
      <input className="field" autoFocus value={path} placeholder="~/Work/my-project" aria-label="Folder path" aria-invalid={error !== null} readOnly={busy} onChange={(event) => setPath(event.target.value)} />
      <button type="submit" className="btn" aria-disabled={busy || path.trim() === "" || undefined}>
        {busy ? "Checking…" : "Add"}
      </button>
      <button type="button" className="btn" onClick={onClose}>
        Cancel
      </button>
      {error === null ? (
        <span className="muted small">{ADD_FOLDER_HELP}</span>
      ) : (
        <span className="inline-error" role="alert">
          {FOLDER_CHECK_TEXT[error]}
        </span>
      )}
    </form>
  )
}

function Making({ rows, onRetry }: { rows: readonly ImportRow[]; onRetry: (row: ImportRow) => void }) {
  return (
    <ul className="setup-making" aria-live="polite">
      {rows.map((row) => (
        <li key={row.key}>
          {row.status === "done" ? <SetupIcon name="check" className="setup-ok" /> : row.status === "failed" ? <SetupIcon name="cross" className="setup-bad" /> : <Spinner />}
          <b>{row.name}</b>
          <span className={row.status === "failed" ? "small setup-bad" : "muted small"}>{importText(row)}</span>
          {row.status === "failed" && (
            <button type="button" className="btn small" aria-label={`Retry ${row.name}`} onClick={() => onRetry(row)}>
              Retry
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}

// What to focus once the next render is on screen.
type FocusNext = { key: string; what: ".setup-open" | ".setup-resume input" | ".setup-name" | ".setup-tick input" } | "heading" | "add"

export function SetupProjects({ projects, dark, focusRow }: { projects: Projects; dark: boolean; focusRow: { key: string; what: "resume" | "name" } | null }) {
  const [adding, setAdding] = useState(false)
  const section = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const focusNext = useRef<FocusNext | null>(null)
  useEffect(() => {
    const next = focusNext.current
    focusNext.current = null
    if (next === null) return
    if (next === "heading") return heading.current?.focus()
    if (next === "add") return addButton.current?.focus()
    section.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(next.key)}"] ${next.what}`)?.focus()
  })
  // The footer asks for a row: its details are open by now.
  useEffect(() => {
    if (focusRow === null) return
    const what = focusRow.what === "resume" ? ".setup-resume input" : ".setup-name"
    section.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(focusRow.key)}"] ${what}`)?.focus()
  }, [focusRow])

  const { phase, shown, next, handoff } = projects
  // The link to the lead goes away once sent; keep the focus in this section.
  useEffect(() => {
    if (handoff.phase === "sent" && (document.activeElement === null || document.activeElement === document.body)) heading.current?.focus()
  }, [handoff.phase])
  const listed = shown.length > 0
  const noneTitle = emptyTitle(phase === "failed", projects.notes)
  // The lead can take the herdr rows once the owner has gone past the first few, or when those are all.
  const herdr = shown.some((project) => project.source === "herdr" && project.state !== "has_space")
  const offerLead = herdr && (projects.expanded || next === null)
  const line =
    phase === "looking" ? "Looking…" : phase === "making" ? importLine(projects.rows) : listed ? "Each ticked one becomes a project. Got6 clones it unless it resumes in your own folder." : null
  const add =
    phase === "device" ? null : adding ? (
      <AddFolder
        onClose={() => {
          focusNext.current = "add"
          setAdding(false)
        }}
        onAdded={(project) => {
          focusNext.current = { key: projects.addTyped(project), what: ".setup-tick input" }
          setAdding(false)
        }}
      />
    ) : (
      <button ref={addButton} type="button" className="link-button" onClick={() => setAdding(true)}>
        Add a folder…
      </button>
    )
  const lookButton = (label: string) => (
    <button
      type="button"
      className="link-button"
      onClick={() => {
        focusNext.current = "heading"
        projects.look()
      }}
    >
      {label}
    </button>
  )

  return (
    <section className="setup-sec" ref={section}>
      <div className="setup-sec-head">
        <h3 ref={heading} tabIndex={-1}>
          Your projects
        </h3>
        {line !== null && (
          <p className="muted small" role={phase === "looking" || phase === "making" ? "status" : undefined}>
            {line}
          </p>
        )}
      </div>
      {phase !== "making" && phase !== "device" && (
        <ul className="setup-sources" aria-label="Where Got6 looks">
          {statusRows(projects.sources, phase === "looking").map((row) => (
            <li key={row.id} className="setup-source-line" data-source={row.id}>
              <b>{row.name}</b>
              <span className={row.retry ? "small" : "muted small"} role={row.searching ? undefined : "status"}>
                {row.searching && <Spinner />}
                {row.text}
                {row.retry && lookButton("Retry")}
              </span>
            </li>
          ))}
        </ul>
      )}
      {phase !== "making" &&
        phase !== "looking" &&
        projects.notes.length > 0 && (
          <div className="setup-notes">
            {projects.notes.map((note) => (
              <p key={note} className="muted small" role="status">
                {note}
              </p>
            ))}
            {phase === "ready" && lookButton("Look again")}
          </div>
        )}
      {phase === "looking" && !listed && (
        <ul className="setup-skeleton" aria-hidden="true">
          {[1, 2, 3, 4, 5].map((n) => (
            <li key={n}>
              <i />
              <b />
              <em />
            </li>
          ))}
        </ul>
      )}
      {phase === "making" && (
        <Making
          rows={projects.rows}
          onRetry={(row) => {
            focusNext.current = "heading"
            projects.retry(row)
          }}
        />
      )}
      {phase === "device" && (
        <div className="setup-none">
          <p>
            <b>Only on the PC</b>
          </p>
          <p className="muted small">Got6 looks for your projects only there. Make projects any time from the Lead page.</p>
        </div>
      )}
      {phase !== "device" && phase !== "making" && (
        <>
          {(phase === "failed" || (phase === "ready" && !listed)) && (
            <div className="setup-none">
              {noneTitle !== null && (
                <p>
                  <b>{noneTitle}</b>
                </p>
              )}
              <p className="muted small">Make projects any time from the Lead page.</p>
            </div>
          )}
          {listed && (
            <ul className="setup-projects">
              {shown.map((project) => (
                <ProjectRow key={foundKey(project)} project={project} projects={projects} dark={dark} />
              ))}
            </ul>
          )}
          <div className="setup-links">
            {phase === "failed" && lookButton("Try again")}
            {next !== null && (
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  const [first] = next.rows
                  if (first !== undefined) focusNext.current = { key: foundKey(first), what: ".setup-open" }
                  projects.showMore()
                }}
              >
                {moreLabel(next)}
              </button>
            )}
            {add}
            {offerLead && handoff.phase !== "sent" && (
              <button
                type="button"
                className="link-button"
                aria-disabled={handoff.phase === "sending" || undefined}
                onClick={() => void projects.askLead()}
              >
                {handoff.phase === "sending" ? "Sending…" : "Let the lead import from herdr"}
              </button>
            )}
            {handoff.phase === "sent" && (
              <span className="muted small" role="status">
                {handoff.note}
              </span>
            )}
            {handoff.phase === "failed" && (
              <span className="inline-error" role="alert">
                {handoff.note}
              </span>
            )}
          </div>
        </>
      )}
    </section>
  )
}
