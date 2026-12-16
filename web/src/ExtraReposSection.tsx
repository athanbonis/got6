import { useCallback, useEffect, useId, useState, type FormEvent } from "react"
import { MAX_EXTRA_REPOS } from "../../src/shared/extraRepos.js"
import { fetchExtraRepos, saveExtraRepos } from "./api.js"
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

  return (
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
  )
}
