import { useCallback, useEffect, useState, type FormEvent } from "react"
import type { AccountUsage } from "../../src/shared/types.js"
import { addAccount, deleteLoginData, fetchAccounts, removeAccount, setAccountFallback, type AccountResult } from "./accountsApi.js"
import { accountErrorText, accountUsageFor, DELETE_LOGIN_TEXT, removeConfirmText, ringsText, signInCommand, type AccountItem, type AccountsList, type KindAccounts } from "./accountsView.js"
import { Dialog } from "./Dialog.js"

type Ask = { kind: string; account: AccountItem; action: "remove" | "delete"; agents: string[] }

function AccountRow({ account, kind, usage, kept, onRemove, onDelete }: { account: AccountItem; kind: string; usage: readonly AccountUsage[]; kept: boolean; onRemove: () => void; onDelete: () => void }) {
  const rings = ringsText(accountUsageFor(account.owner, usage))
  return (
    <li className="account-row">
      <span className="name">{account.label}</span>
      {kept && <span className="muted small"> removed, login folder kept</span>}
      {rings !== null && <span className="muted small" title="Plan limits used"> · {rings}</span>}
      {account.users.length > 0 && <span className="muted small"> · used by {account.users.join(", ")}</span>}{" "}
      {kept ? (
        <button type="button" className="reset" onClick={onDelete} aria-label={`Delete login data of ${account.label} (${kind})`}>
          Delete login data
        </button>
      ) : (
        <button type="button" className="reset" onClick={onRemove} aria-label={`Remove ${account.label} (${kind})`}>
          Remove
        </button>
      )}
      {!kept && account.signIn !== null && (
        <details className="small">
          <summary>How to sign in</summary>
          <p className="muted">Open a terminal and run the line below, then sign in as asked. The agent keeps its login in this folder. Got6 never reads or copies it.</p>
          <pre className="account-signin">{signInCommand(account.signIn)}</pre>
        </details>
      )}
    </li>
  )
}

function KindAccountsView({ entry, usage, reload }: { entry: KindAccounts; usage: readonly AccountUsage[]; reload: () => Promise<void> }) {
  const [label, setLabel] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)

  const finish = async (result: AccountResult): Promise<boolean> => {
    setBusy(false)
    if (!result.ok) {
      setError(accountErrorText(result.error))
      return false
    }
    setError(null)
    await reload()
    return true
  }

  const add = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (busy || label.trim() === "") return
    setBusy(true)
    if (await finish(await addAccount(entry.kind, label.trim()))) setLabel("")
  }

  const remove = async (account: AccountItem, confirm: boolean): Promise<void> => {
    setBusy(true)
    const result = await removeAccount(entry.kind, account.id, confirm)
    if (!result.ok && result.error === "in_use") {
      setBusy(false)
      setAsk({ kind: entry.kind, account, action: "remove", agents: result.agents ?? [] })
      return
    }
    setAsk(null)
    await finish(result)
  }

  const wipe = async (account: AccountItem): Promise<void> => {
    setBusy(true)
    setAsk(null)
    await finish(await deleteLoginData(entry.kind, account.id))
  }

  return (
    <div className="row">
      <div>
        <span className="name">{entry.label}</span>
      </div>
      <div className="ctl">
        <label className="small">
          <input type="checkbox" checked={entry.fallback} disabled={busy} onChange={(event) => void setAccountFallback(entry.kind, event.target.checked).then(finish)} /> Use another account when this one is full
        </label>
      </div>
      <ul className="account-list">
        <li className="account-row">
          <span className="name">Default</span>
          <span className="muted small"> your usual login{ringsText(accountUsageFor(entry.label, usage)) !== null ? ` · ${ringsText(accountUsageFor(entry.label, usage))}` : ""}</span>
        </li>
        {entry.accounts.map((account) => (
          <AccountRow key={account.id} account={account} kind={entry.kind} usage={usage} kept={false} onRemove={() => void remove(account, false)} onDelete={() => undefined} />
        ))}
        {entry.kept.map((account) => (
          <AccountRow key={account.id} account={account} kind={entry.kind} usage={usage} kept onRemove={() => undefined} onDelete={() => setAsk({ kind: entry.kind, account, action: "delete", agents: [] })} />
        ))}
      </ul>
      <form className="ctl" onSubmit={(event) => void add(event)}>
        <input className="field" value={label} maxLength={40} placeholder="Name, e.g. Work" aria-label={`New ${entry.label} account name`} disabled={busy} onChange={(event) => setLabel(event.target.value)} />{" "}
        <button type="submit" className="btn" disabled={busy || label.trim() === ""}>
          Add account
        </button>
      </form>
      {error !== null && (
        <div className="desc inline-error" role="alert">
          {error}
        </div>
      )}
      <div className="desc">Fallback only picks the account for a new start or a handover, never for a running agent. The default account cannot be removed.</div>
      {ask !== null && (
        <Dialog label={ask.action === "remove" ? `Remove ${ask.account.label}` : `Delete login data of ${ask.account.label}`} size="narrow" onClose={() => setAsk(null)}>
          <div className="manage-form">
            <p>{ask.action === "remove" ? removeConfirmText(ask.account.label, ask.agents) : DELETE_LOGIN_TEXT}</p>
            <div className="space-panel-actions">
              <button type="button" className="btn" disabled={busy} onClick={() => void (ask.action === "remove" ? remove(ask.account, true) : wipe(ask.account))}>
                {ask.action === "remove" ? "Remove" : "Delete login data"}
              </button>
              <button type="button" className="btn" onClick={() => setAsk(null)}>
                Cancel
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  )
}

// Settings, Accounts (beta): per agent kind, the accounts with their limits, add, remove and sign-in help. Hidden while the setting is off.
export function AccountsSection({ usage }: { usage: readonly AccountUsage[] }) {
  const [list, setList] = useState<AccountsList | null>(null)
  const reload = useCallback(async () => {
    setList(await fetchAccounts())
  }, [])
  useEffect(() => {
    void reload()
    const timer = setInterval(() => void reload(), 5000)
    return () => clearInterval(timer)
  }, [reload])

  if (list === null || !list.enabled || list.kinds.length === 0) return null
  return (
    <section className="grp" id="settings-accounts" aria-labelledby="settings-h-accounts">
      <h2 id="settings-h-accounts">
        Accounts<span className="tag beta">Beta</span>
      </h2>
      <div className="card">
        {list.kinds.map((entry) => (
          <KindAccountsView key={entry.kind} entry={entry} usage={usage} reload={reload} />
        ))}
      </div>
      <p className="muted small">Each added account has its own login folder in Got6's data folder. Codex and Antigravity use one account.</p>
    </section>
  )
}
