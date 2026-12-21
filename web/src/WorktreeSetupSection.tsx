import { useCallback, useEffect, useId, useState, type FormEvent } from "react"
import { MAX_SETUP_COMMAND, type WorktreeSetup, type WorktreeSetupView } from "../../src/shared/worktreeSetup.js"
import { fetchWorktreeSetup, saveWorktreeSetup } from "./api.js"
import { commandProblem, setupSaveText, toggledFiles, type SetupSaveError } from "./worktreeSetup.js"
import { useReportChanged } from "./advancedChanges.js"

// Where the setup is read and saved, and how it is named: a space's own, or one attached repo's (Spaces as folders).
export interface SetupSource {
  key: string
  load: () => Promise<WorktreeSetupView | null>
  save: (setup: WorktreeSetup) => Promise<{ ok: true } | { ok: false; error: SetupSaveError }>
  title: string
  hint: string
  filesLegend: string
}

interface WorktreeSetupSectionProps {
  spaceId: string
  disabled: boolean
  source?: SetupSource
}

function spaceSource(spaceId: string): SetupSource {
  return {
    key: spaceId,
    load: () => fetchWorktreeSetup(spaceId),
    save: (setup) => saveWorktreeSetup(spaceId, setup),
    title: "New worktree",
    hint: "For agents that start in their own worktree. Off until you set it.",
    filesLegend: "Files to copy from this project's folder",
  }
}

// Opt-in: ignored files copied into each new agent worktree, and one command run there before its first message.
export function WorktreeSetupSection({ spaceId, disabled, source: given }: WorktreeSetupSectionProps) {
  const source = given ?? spaceSource(spaceId)
  return <SetupForm key={source.key} source={source} disabled={disabled} />
}

function SetupForm({ source, disabled }: { source: SetupSource; disabled: boolean }) {
  const id = useId()
  const [view, setView] = useState<WorktreeSetupView | null>(null)
  const [failed, setFailed] = useState(false)
  const [files, setFiles] = useState<string[]>([])
  const [command, setCommand] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  // The form is keyed by the source, so the first one it gets stays for its life.
  const [{ load: read, save: write }] = useState(source)
  const load = useCallback(async () => {
    const next = await read()
    setFailed(next === null)
    setView(next)
    if (next) {
      setFiles(next.files)
      setCommand(next.command)
    }
  }, [read])

  useEffect(() => {
    void load()
  }, [load])
  useReportChanged("worktreeSetup", view !== null && (view.files.length > 0 || view.command !== ""))

  if (failed) return <p className="muted small">Could not load the worktree setup.</p>
  if (view === null) return null

  const problem = commandProblem(command)
  const changed = command.trim() !== view.command || files.length !== view.files.length || files.some((file, index) => file !== view.files[index])

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (saving || problem !== null || !changed) return
    setSaving(true)
    setError(null)
    const result = await write({ files, command: command.trim() })
    setSaving(false)
    if (!result.ok) {
      setError(setupSaveText(result.error))
      return
    }
    setSaved(true)
    await load()
  }

  const shown = error ?? problem
  return (
    <form className="worktree-setup-form" aria-labelledby={`${id}-title`} onSubmit={(event) => void submit(event)}>
      <h2 id={`${id}-title`} className="space-panel-title">
        {source.title}
      </h2>
      <p className="muted small">{source.hint}</p>
      {view.available ? (
        <fieldset className="worktree-files" disabled={disabled || saving}>
          <legend className="small">{source.filesLegend}</legend>
          {view.candidates.length === 0 ? (
            <p className="muted small">No ignored files found at the top of this folder.</p>
          ) : (
            view.candidates.map((file) => (
              <label key={file} className="small">
                <input
                  type="checkbox"
                  checked={files.includes(file)}
                  onChange={() => {
                    setFiles(toggledFiles(view.candidates, files, file))
                    setSaved(false)
                    setError(null)
                  }}
                />{" "}
                <code>{file}</code>
              </label>
            ))
          )}
          {view.otherLines.some((line) => line.trim() !== "") && (
            <>
              <p className="muted small">Also copied, from the repo's own list:</p>
              <pre className="small">{view.otherLines.join("\n")}</pre>
            </>
          )}
        </fieldset>
      ) : (
        <p className="muted small">Files can be copied only when this project's folder is the top of a git repository.</p>
      )}
      <label className="small" htmlFor={`${id}-command`}>
        Setup command, run once in each new worktree
      </label>
      <input
        id={`${id}-command`}
        className="field"
        value={command}
        maxLength={MAX_SETUP_COMMAND}
        placeholder="e.g. pnpm install"
        disabled={disabled}
        readOnly={saving}
        spellCheck={false}
        aria-describedby={shown !== null ? `${id}-error` : undefined}
        onChange={(event) => {
          setCommand(event.target.value)
          setSaved(false)
          setError(null)
        }}
      />
      {shown !== null && (
        <p className="inline-error" id={`${id}-error`} role="alert">
          {shown}
        </p>
      )}
      <div className="space-panel-actions">
        <button type="submit" className="btn" disabled={disabled || saving || problem !== null || !changed}>
          {saving ? "Saving…" : "Save"}
        </button>
        {saved && !changed && <span className="muted small">Saved.</span>}
      </div>
    </form>
  )
}
