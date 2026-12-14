import { useCallback, useEffect, useId, useState } from "react"
import { fetchRepoTrust, saveRepoTrust } from "./agentApi.js"
import { orgTrustConfirm, trustSpaceOrg, type RepoTrustView } from "./trustedOrgsApi.js"

export const REPO_TRUST_LABEL = "Trust this repo's agent settings"
export const REPO_TRUST_NOTE = "Off: Claude agents here skip the repo's own hooks, settings and MCP servers; your own claude.ai connectors and MCP servers still work. Clones start off unless they are from your own GitHub account or a trusted org. Applies from each agent's next run."
export const REPO_TRUST_CONFIRM = "Sure? The repo's hooks and MCP servers then run as you."

type Asking = "repo" | "org" | null

// The space's "Trust this repo's agent settings" switch, and "Trust everything from <org>" while it is off. Both ask "Sure?" first.
export function RepoTrustSection({ spaceId, disabled }: { spaceId: string; disabled: boolean }) {
  const id = useId()
  const [view, setView] = useState<RepoTrustView | null>(null)
  const [asking, setAsking] = useState<Asking>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setView(await fetchRepoTrust(spaceId))
  }, [spaceId])

  useEffect(() => {
    void load()
  }, [load])

  if (view === null) return null
  const { on, org, also } = view

  const run = async (work: () => Promise<boolean>): Promise<void> => {
    if (saving) return
    setAsking(null)
    setSaving(true)
    setError(null)
    const saved = await work()
    setSaving(false)
    if (!saved) return setError("Could not save. Try again.")
    await load()
  }

  return (
    <fieldset className="worktree-files" disabled={disabled || saving} aria-describedby={error !== null ? `${id}-error` : undefined}>
      <legend className="space-panel-title">Repo trust</legend>
      <label className="small">
        <input type="checkbox" checked={on || asking === "repo"} onChange={(event) => (event.target.checked ? setAsking("repo") : void run(() => saveRepoTrust(spaceId, false)))} /> {REPO_TRUST_LABEL}
      </label>
      {!on && asking === null && (
        <p className="small">
          <button type="button" className="btn" onClick={() => setAsking("repo")}>
            Trust this repo
          </button>
          {org !== null && (
            <>
              {" "}
              <button type="button" className="btn" onClick={() => setAsking("org")}>
                Trust everything from {org}
              </button>
            </>
          )}
        </p>
      )}
      {asking !== null && (
        <p className="small">
          {asking === "org" && org !== null ? orgTrustConfirm(org, also) : REPO_TRUST_CONFIRM}{" "}
          <button type="button" className="btn" onClick={() => void run(() => (asking === "org" ? trustSpaceOrg(spaceId) : saveRepoTrust(spaceId, true)))}>
            Yes, trust {asking === "org" ? org : "it"}
          </button>{" "}
          <button type="button" className="btn" onClick={() => setAsking(null)}>
            Cancel
          </button>
        </p>
      )}
      <p className="muted small">{REPO_TRUST_NOTE}</p>
      {error !== null && (
        <p className="inline-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </fieldset>
  )
}
