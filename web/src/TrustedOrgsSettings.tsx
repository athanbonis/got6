import { useCallback, useEffect, useState } from "react"
import { fetchTrustedOrgs, removeTrustedOrg } from "./trustedOrgsApi.js"

export const TRUSTED_ORGS_NOTE = "New clones from these GitHub orgs start trusted. Removing one changes only later clones; projects keep their own switch."

// Settings: the trusted GitHub orgs, each with Remove. Orgs are added from a space's "Trust everything from <org>".
export function TrustedOrgsSettings({ onCount }: { onCount?: (orgs: number) => void }) {
  const [orgs, setOrgs] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => setOrgs(await fetchTrustedOrgs()), [])
  useEffect(() => {
    void load()
  }, [load])
  useEffect(() => onCount?.(orgs?.length ?? 0), [orgs, onCount])

  const remove = async (org: string): Promise<void> => {
    setBusy(true)
    setError(null)
    const done = await removeTrustedOrg(org)
    setBusy(false)
    if (!done) setError("Could not remove. Try again.")
    await load()
  }

  return (
    <div className="card" id="settings-row-trustedOrgs">
      <div className="row">
        <div>
          <span className="name">Trusted orgs</span>
        </div>
        <div className="desc">{TRUSTED_ORGS_NOTE}</div>
      </div>
      {orgs === null && <p className="muted small">Could not load the list.</p>}
      {orgs !== null && orgs.length === 0 && <p className="muted small">None yet.</p>}
      {orgs?.map((org) => (
        <div className="row" key={org}>
          <div>
            <span className="name">{org}</span>
          </div>
          <div className="ctl">
            <button type="button" className="btn" disabled={busy} onClick={() => void remove(org)} aria-label={`Remove ${org}`}>
              Remove
            </button>
          </div>
        </div>
      ))}
      {error !== null && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
