import { useCallback, useEffect, useId, useState, type FormEvent } from "react"
import { MAX_EXTRA_REPOS, appendExtraRepo } from "../../src/shared/extraRepos.js"
import { createExtraRepo, fetchExtraRepos, saveExtraRepos } from "./api.js"
import { NewRepoForm } from "./NewRepoForm.js"
import { repoActionText } from "./spaceRepos.js"
import { extraReposText, reposFromText } from "./extraRepos.js"
import { useReportChanged } from "./advancedChanges.js"

interface ExtraReposSectionProps {
  spaceId: string
  disabled: boolean
}

// Other local repos this space's agents work in; each new agent in its own worktree gets one in each.
export function ExtraReposSection({ spaceId, disabled }: ExtraReposSectionProps) {
  const id = useId()
  const [saved, setSaved] = useState<string[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [draft, setDraft] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  // The "New repo" name field while it is open; null when closed.
  const [newName, setNewName] = useState<string | null>(null)
  // A repo already at the new repo's place, offered to add instead.
  const [existing, setExisting] = useState<string | null>(null)

  const load = useCallback(async () => {
    const next = await fetchExtraRepos(spaceId)
    setFailed(next === null)
    setSaved(next?.repos ?? null)
    if (next) setDraft(next.repos.join("\n"))
  }, [spaceId])

  useEffect(() => {
    void load()
  }, [load])
  useReportChanged("extraRepos", saved !== null && saved.length > 0)

  if (failed) return <p className="muted small">Could not load the extra repos.</p>
  if (saved === null) return null

  const repos = reposFromText(draft)
  const changed = repos.length !== saved.length || repos.some((repo, index) => repo !== saved[index])

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (saving || !changed) return
    setSaving(true)
    setError(null)
    const result = await saveExtraRepos(spaceId, repos)
    setSaving(false)
    if (!result.ok) {
      setError(extraReposText(result.error, result.index === undefined ? undefined : repos[result.index]))
      return
    }
    setDone(true)
    await load()
  }

  // git init and an empty first commit in Got6's folder, then added to the saved list. Unsaved edits in the box stay.
  const create = async (name: string): Promise<void> => {
    setSaving(true)
    setError(null)
    const result = await createExtraRepo(spaceId, name)
    setSaving(false)
    if (result.ok) {
      setNewName(null)
      await reload()
      return
    }
    if (result.error === "exists_repo" && result.path !== undefined) {
      setExisting(result.path)
      return
    }
    setError(result.error === "too_many" ? extraReposText("too_many") : repoActionText(result.error))
  }

  // The repo already there, added to the saved list as a path.
  const addExisting = async (folder: string): Promise<void> => {
    const next = appendExtraRepo(saved, folder)
    if (!next.ok) {
      setError(extraReposText("too_many"))
      return
    }
    setSaving(true)
    setError(null)
    const result = await saveExtraRepos(spaceId, next.repos)
    setSaving(false)
    if (!result.ok) {
      setError(extraReposText(result.error, folder))
      return
    }
    setExisting(null)
    setNewName(null)
    await reload()
  }

  // Keeps a draft the owner was editing; takes the new list when the box still matched the old one.
  const reload = async (): Promise<void> => {
    const next = await fetchExtraRepos(spaceId)
    if (next === null) return
    if (!changed) setDraft(next.repos.join("\n"))
    setSaved(next.repos)
  }

  return (
    <>
    <form className="worktree-setup-form" aria-labelledby={`${id}-title`} onSubmit={(event) => void submit(event)}>
      <h2 id={`${id}-title`} className="space-panel-title">
        Extra repos
      </h2>
      <p className="muted small">
        New agents also get a worktree in each of these: a folder path or a GitHub org/repo, one per line, at most {MAX_EXTRA_REPOS}.
      </p>
      <textarea
        id={`${id}-repos`}
        className="field"
        rows={3}
        value={draft}
        placeholder={"e.g. C:\\code\\api or acme/api"}
        disabled={disabled}
        readOnly={saving}
        spellCheck={false}
        aria-labelledby={`${id}-title`}
        aria-describedby={error !== null ? `${id}-error` : undefined}
        onChange={(event) => {
          setDraft(event.target.value)
          setDone(false)
          setError(null)
        }}
      />
      {error !== null && (
        <p className="inline-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
      <div className="space-panel-actions">
        <button type="submit" className="btn" disabled={disabled || saving || !changed}>
          {saving ? "Saving…" : "Save"}
        </button>
        {done && !changed && <span className="muted small">Saved.</span>}
      </div>
    </form>
    {existing !== null && (
      <div className="space-panel-actions" role="alertdialog" aria-label="Confirm">
        <p className="small">{existing} is already a repo. Add it instead? Nothing in it changes.</p>
        <button type="button" className="btn" disabled={saving} onClick={() => void addExisting(existing)}>
          Add
        </button>
        <button type="button" className="btn" disabled={saving} onClick={() => setExisting(null)}>
          Cancel
        </button>
      </div>
    )}
    <NewRepoForm
      name={newName}
      onName={(name) => {
        setNewName(name)
        setError(null)
        setExisting(null)
      }}
      onCreate={(name) => void create(name)}
      busy={saving}
      disabled={disabled}
      where="added to this list"
    />
    </>
  )
}
