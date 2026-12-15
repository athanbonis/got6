import { useCallback, useEffect, useId, useState } from "react"
import { fetchAccounts, fetchSpaceAccounts, setSpaceAccount } from "./accountsApi.js"
import { accountErrorText, pickableKinds, type AccountsList } from "./accountsView.js"

const DEFAULT = ""
// Same value as USUAL_LOGIN in src/shared/accounts.ts: the usual login itself, whatever the default is.
const USUAL = "usual"

// The space's home account per agent kind (multiple accounts, beta). Shown only for kinds with added accounts.
export function SpaceAccountSection({ spaceId, disabled }: { spaceId: string; disabled: boolean }) {
  const id = useId()
  const [list, setList] = useState<AccountsList | null>(null)
  const [choices, setChoices] = useState<Record<string, string | null>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const [accounts, chosen] = await Promise.all([fetchAccounts(), fetchSpaceAccounts(spaceId)])
    setList(accounts)
    setChoices(chosen ?? {})
  }, [spaceId])
  useEffect(() => {
    void load()
  }, [load])

  const kinds = pickableKinds(list).filter((kind) => kind.accounts.length > 0)
  if (kinds.length === 0) return null

  const choose = async (kind: string, value: string): Promise<void> => {
    setSaving(true)
    setError(null)
    const result = await setSpaceAccount(spaceId, kind, value === DEFAULT ? null : value)
    setSaving(false)
    if (!result.ok) setError(accountErrorText(result.error))
    await load()
  }

  return (
    <fieldset className="worktree-files" disabled={disabled || saving}>
      <legend className="space-panel-title">Account</legend>
      {kinds.map((kind) => (
        <label key={kind.kind} className="small" htmlFor={`${id}-${kind.kind}`}>
          {kind.label}{" "}
          <select id={`${id}-${kind.kind}`} className="field" value={choices[kind.kind] ?? DEFAULT} onChange={(event) => void choose(kind.kind, event.target.value)}>
            <option value={DEFAULT}>Default</option>
            <option value={USUAL}>Usual login</option>
            {kind.accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.label}
              </option>
            ))}
          </select>
        </label>
      ))}
      <p className="muted small">New agents here start on this account. The lead and running agents keep theirs.</p>
      {error !== null && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  )
}
