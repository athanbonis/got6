import { useCallback, useEffect, useId, useState, type FormEvent } from "react"
import type { AttachedRepo } from "../../src/shared/spaceRepos.js"
import { attachRepo, createSpaceRepo, detachRepo, fetchRepoClone, fetchRepoSettings, fetchSpaceRepos, previewAttach, saveBranchPrefix, saveRepoSettings } from "./api.js"
import { DuplicatesBanner } from "./DuplicatesBanner.js"
import { SharedClonesList } from "./SharedClonesList.js"
import { PathLink } from "./PathLink.js"
import { fetchedText, setupSharedNote, sharedWithText, signInNote } from "./sharedClones.js"
import { repoActionText } from "./spaceRepos.js"
import { WorktreeSetupSection, type SetupSource } from "./WorktreeSetupSection.js"

interface AttachedReposSectionProps {
  spaceId: string
  disabled: boolean
  onChanged: () => Promise<void>
}

type Confirm = { kind: "outside"; repo: string; path: string } | { kind: "first_time"; repo: string } | { kind: "existing"; path: string } | { kind: "detach"; repo: AttachedRepo; agents: string[] }

function repoSource(repo: AttachedRepo): SetupSource {
  return {
    key: repo.id,
    load: () => fetchRepoSettings(repo.id),
    save: (setup) => saveRepoSettings(repo.id, setup),
    title: `New worktree in ${repo.name}`,
    hint: ["For each worktree an agent asks for in this repo, in any space it is attached to.", setupSharedNote(repo.sharedWith ?? 0)].filter((part) => part !== null).join(" "),
    filesLegend: "Files to copy from the repo's main checkout",
  }
}

// Spaces as folders: the repos attached to a plain-folder space. Agents read them and ask for a worktree before editing.
export function AttachedReposSection({ spaceId, disabled, onChanged }: AttachedReposSectionProps) {
  const id = useId()
  const [repos, setRepos] = useState<AttachedRepo[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [draft, setDraft] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [prefix, setPrefix] = useState("")
  const [prefixSaved, setPrefixSaved] = useState<string | null>(null)
  const [fetching, setFetching] = useState<string | null>(null)
  // The "New repo" name field while it is open; null when closed.
  const [newName, setNewName] = useState<string | null>(null)

  const load = useCallback(async () => {
    const next = await fetchSpaceRepos(spaceId)
    setFailed(next === null)
    setRepos(next?.repos ?? null)
    setPrefix(next?.prefix ?? "")
    setPrefixSaved(next?.prefix ?? null)
    return next
  }, [spaceId])

  useEffect(() => {
    void load()
  }, [load])

  if (failed) return <p className="muted small">Could not load the repos.</p>
  if (repos === null) return null

  const done = async (): Promise<void> => {
    setConfirm(null)
    await load()
    await onChanged()
  }

  const attach = async (repo: string, confirmed: boolean, checked = false): Promise<void> => {
    setBusy(true)
    setError(null)
    // A repo already in Got6 attaches at once. The first time a repo enters Got6 asks before the clone. A local path has no preview.
    const preview = checked || confirmed ? null : await previewAttach(spaceId, repo)
    if (preview?.kind === "other_remote") {
      setBusy(false)
      setError(repoActionText("other_remote"))
      return
    }
    if (preview?.kind === "first_time") {
      setBusy(false)
      setConfirm({ kind: "first_time", repo })
      return
    }
    const result = await attachRepo(spaceId, repo, confirmed)
    setBusy(false)
    if (result.ok) {
      setDraft("")
      await done()
      return
    }
    if (result.error === "confirm_outside" && result.path !== undefined) {
      setConfirm({ kind: "outside", repo, path: result.path })
      return
    }
    setError(repoActionText(result.error))
  }

  // git init and an empty first commit in Got6's folder, then attached. A repo already there is offered instead.
  const create = async (name: string): Promise<void> => {
    setBusy(true)
    setError(null)
    const result = await createSpaceRepo(spaceId, name)
    setBusy(false)
    if (result.ok) {
      setNewName(null)
      await done()
      return
    }
    if (result.error === "exists_repo" && result.path !== undefined) {
      setConfirm({ kind: "existing", path: result.path })
      return
    }
    setError(repoActionText(result.error))
  }

  const detach = async (repo: AttachedRepo, confirmed: boolean): Promise<void> => {
    setBusy(true)
    setError(null)
    const result = await detachRepo(spaceId, repo.id, confirmed)
    setBusy(false)
    if (result.ok) {
      await done()
      return
    }
    if (result.error === "in_use") {
      setConfirm({ kind: "detach", repo, agents: result.agents ?? [] })
      return
    }
    setError(repoActionText(result.error))
  }

  const fetchNow = async (repo: AttachedRepo): Promise<void> => {
    setFetching(repo.id)
    const ok = await fetchRepoClone(repo.id)
    setFetching(null)
    const next = await load()
    // A sign-in failure already shows the space's one line.
    if (!ok && signInNote(next?.repos ?? []) === null) setError("Could not fetch. Check your connection and sign-in, then try again.")
  }

  const savePrefix = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    const result = await saveBranchPrefix(spaceId, prefix.trim())
    setBusy(false)
    if (result.ok) {
      setPrefix(result.prefix)
      setPrefixSaved(result.prefix)
      return
    }
    setError(repoActionText(result.error))
  }

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    const repo = draft.trim()
    if (repo !== "" && !busy) void attach(repo, false)
  }

  return (
    <section className="worktree-setup-form" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="space-panel-title">
        Repos
      </h2>
      <p className="muted small">Agents here read these repos and ask Got6 for their own worktree before editing one.</p>
      {signInNote(repos) !== null && <p className="small">{signInNote(repos)}</p>}
      {repos.length === 0 ? (
        <p className="muted small">No repos attached yet.</p>
      ) : (
        <ul className="team-list small">
          {repos.map((repo) => (
            <li key={repo.id}>
              <strong>{repo.name}</strong> · <PathLink path={repo.path} posix={repo.path.startsWith("/")} />
              {repo.setup !== "" && (
                <span className="muted">
                  {" "}
                  · setup <code className="rt-code">{repo.setup}</code>
                </span>
              )}
              {repo.github !== undefined && (
                <span className="muted">
                  {" "}
                  · {sharedWithText(repo.sharedWith ?? 0)} · {fetchedText(repo.fetchedAt, Date.now())}
                </span>
              )}{" "}
              {repo.github !== undefined && (
                <>
                  <button type="button" className="link-button" disabled={disabled || busy || fetching !== null} onClick={() => void fetchNow(repo)}>
                    {fetching === repo.id ? "Fetching…" : "Fetch"}
                  </button>{" "}
                </>
              )}
              <button type="button" className="link-button" disabled={disabled || busy} aria-expanded={open === repo.id} onClick={() => setOpen(open === repo.id ? null : repo.id)}>
                Settings
              </button>{" "}
              <button type="button" className="link-button" disabled={disabled || busy} onClick={() => void detach(repo, false)}>
                Detach
              </button>
              {open === repo.id && <WorktreeSetupSection spaceId={spaceId} disabled={disabled} source={repoSource(repo)} />}
            </li>
          ))}
        </ul>
      )}
      {confirm !== null && (
        <div className="space-panel-actions" role="alertdialog" aria-label="Confirm">
          <p className="small">
            {confirm.kind === "outside" ? `Attach ${confirm.path}? It is outside Got6's folder.` : confirm.kind === "existing" ? `${confirm.path} is already a repo. Attach it instead? Nothing in it changes.` : confirm.kind === "first_time" ? `${confirm.repo} is not in Got6 yet. It will be cloned once into Got6's folder, and other spaces can then share that clone.` : `${repoActionText("in_use", confirm.agents)} Detach ${confirm.repo.name} anyway?`}
          </p>
          <button type="button" className="btn" disabled={busy} onClick={() => void (confirm.kind === "outside" ? attach(confirm.repo, true) : confirm.kind === "existing" ? attach(confirm.path, false, true).then(() => setNewName(null)) : confirm.kind === "first_time" ? attach(confirm.repo, false, true) : detach(confirm.repo, true))}>
            {confirm.kind === "outside" || confirm.kind === "existing" ? "Attach" : confirm.kind === "first_time" ? "Clone and attach" : "Detach"}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => setConfirm(null)}>
            Cancel
          </button>
        </div>
      )}
      <form className="space-panel-actions" onSubmit={submit}>
        <input
          className="field"
          aria-label="Repo to attach"
          value={draft}
          placeholder="acme/api or C:\code\api"
          disabled={disabled}
          readOnly={busy}
          spellCheck={false}
          aria-describedby={error !== null ? `${id}-error` : undefined}
          onChange={(event) => {
            setDraft(event.target.value)
            setError(null)
          }}
        />
        <button type="submit" className="btn" disabled={disabled || busy || draft.trim() === ""}>
          {busy ? "Working…" : "Attach"}
        </button>
        {newName === null && (
          <button type="button" className="link-button" disabled={disabled || busy} onClick={() => setNewName("")}>
            New repo
          </button>
        )}
      </form>
      {newName !== null && (
        <form
          className="space-panel-actions"
          onSubmit={(event) => {
            event.preventDefault()
            if (!busy && newName.trim() !== "") void create(newName.trim())
          }}
        >
          <label className="small" htmlFor={`${id}-new`}>
            New repo name
          </label>
          <input
            id={`${id}-new`}
            className="field"
            value={newName}
            maxLength={80}
            placeholder="billing-api"
            disabled={disabled}
            readOnly={busy}
            spellCheck={false}
            autoFocus
            onChange={(event) => {
              setNewName(event.target.value)
              setError(null)
            }}
          />
          <button type="submit" className="btn" disabled={disabled || busy || newName.trim() === ""}>
            {busy ? "Working…" : "Create repo"}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => setNewName(null)}>
            Cancel
          </button>
          <p className="muted small">An empty git repo in Got6's repos folder, with one empty first commit, attached here. Needs git.</p>
        </form>
      )}
      {repos.some((repo) => (repo.sharedWith ?? 0) > 0) && (
        <form
          className="space-panel-actions"
          onSubmit={(event) => {
            event.preventDefault()
            if (!busy && prefix.trim() !== "" && prefix.trim() !== prefixSaved) void savePrefix()
          }}
        >
          <label className="small" htmlFor={`${id}-prefix`}>
            Branch prefix for shared repos
          </label>
          <input id={`${id}-prefix`} className="field" value={prefix} maxLength={12} disabled={disabled} readOnly={busy} spellCheck={false} placeholder="auto from the space name" onChange={(event) => setPrefix(event.target.value)} />
          <button type="submit" className="btn" disabled={disabled || busy || prefix.trim() === "" || prefix.trim() === prefixSaved}>
            Save
          </button>
          <p className="muted small">Agents here name branches prefix/type/name in repos other spaces use too. Existing branches keep their names.</p>
        </form>
      )}
      <DuplicatesBanner disabled={disabled || busy} onChanged={done} />
      <SharedClonesList disabled={disabled || busy} />
      {error !== null && (
        <p className="inline-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
