import { useCallback, useEffect, useState } from "react"
import { apiFetch } from "./apiFetch.js"

interface Status {
  connected: boolean
  site: string | null
  email: string | null
  tokenEnding: string | null
}

async function readStatus(): Promise<Status | null> {
  try {
    const response = await apiFetch("/api/connectors/jira", { cache: "no-store" })
    return response.ok ? ((await response.json()) as Status) : null
  } catch {
    return null
  }
}

// Settings > Agents & providers > Jira: a site, an email and a personal API token. The token box is a password box, emptied once sent;
// the token is never shown again. Without one the Jira tools are off and agents use their own connectors.
export function JiraSettings() {
  const [status, setStatus] = useState<Status | null>(null)
  const [site, setSite] = useState("")
  const [email, setEmail] = useState("")
  const [token, setToken] = useState("")
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => setStatus(await readStatus()), [])
  useEffect(() => {
    void load()
  }, [load])

  const save = async (): Promise<void> => {
    setBusy(true)
    setNote(null)
    try {
      const response = await apiFetch("/api/connectors/jira", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ site, email, token }) })
      if (response.ok) {
        setToken("")
        setStatus((await response.json()) as Status)
      } else setNote("Check the site (https://yourteam.atlassian.net), the email and the token.")
    } catch {
      setNote("Could not save.")
    }
    setBusy(false)
  }

  const clear = async (): Promise<void> => {
    setBusy(true)
    await apiFetch("/api/connectors/jira", { method: "DELETE" }).catch(() => undefined)
    setBusy(false)
    await load()
  }

  return (
    <>
      <h3 className="grp-sub" id="settings-row-jiraGroup">
        Jira
      </h3>
      <div className="card">
        <p className="muted small">Gives every agent read-only Jira tools: search, open issue, my open issues, comments. Off until you paste a personal API token; then agents of every kind get these. Without it they use their own Jira connector.</p>
        {status?.connected === true ? (
          <>
            <p className="small">
              Connected to {status.site} as {status.email}
              {status.tokenEnding !== null ? ` (token ending ${status.tokenEnding})` : ""}.
            </p>
            <button type="button" className="btn" disabled={busy} onClick={() => void clear()}>
              Remove token
            </button>
          </>
        ) : (
          <>
            <label className="small" htmlFor="jira-site">
              Site <input id="jira-site" className="field" value={site} placeholder="https://yourteam.atlassian.net" autoComplete="off" onChange={(event) => setSite(event.target.value)} />
            </label>
            <label className="small" htmlFor="jira-email">
              Email <input id="jira-email" className="field" value={email} autoComplete="off" onChange={(event) => setEmail(event.target.value)} />
            </label>
            <label className="small" htmlFor="jira-token">
              API token <input id="jira-token" className="field" type="password" value={token} autoComplete="off" onChange={(event) => setToken(event.target.value)} />
            </label>
            <button type="button" className="btn" disabled={busy || site === "" || email === "" || token === ""} onClick={() => void save()}>
              Save
            </button>
          </>
        )}
        {note !== null && <p className="inline-error small">{note}</p>}
      </div>
    </>
  )
}
