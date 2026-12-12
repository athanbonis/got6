import { useCallback, useEffect, useState, type FormEvent } from "react"
import type { AccountUsage } from "../../src/shared/types.js"
import { addAccount, addFolderAccount, deleteLoginData, fetchAccounts, openSignIn, removeAccount, setAccountFallback, type AccountResult } from "./accountsApi.js"
import { accountErrorText, accountUsageFor, DELETE_LOGIN_TEXT, FORGET_TEXT, removeConfirmText, ringsText, signInWhere, type AccountItem, type AccountsList, type KindAccounts } from "./accountsView.js"
import { CodeBlock } from "./CodeBlock.js"
import { Dialog } from "./Dialog.js"

type Ask = { kind: string; account: AccountItem; action: "remove" | "delete"; agents: string[] }

function AccountRow({ account, kind, usage, kept, busy, hint, onRemove, onDelete, onSignIn }: { account: AccountItem; kind: string; usage: readonly AccountUsage[]; kept: boolean; busy: boolean; hint: boolean; onRemove: () => void; onDelete: () => void; onSignIn: () => void }) {
  const rings = ringsText(accountUsageFor(account.owner, usage))
  const own = account.folder !== undefined
  const signIn = account.signIn
  return (
    <li className="account-row">
      <span className="account-info">
        <span className="name">{account.label}</span>
        {kept && <span className="muted small"> {own ? "removed, your folder is left as is" : "removed, login folder kept"}</span>}
        {rings !== null && <span className="muted small" title="Plan limits used"> · {rings}</span>}
        {account.users.length > 0 && <span className="muted small"> · used by {account.users.join(", ")}</span>}
        {own && (
          <span className="muted small account-folder" title="Your own folder. Got6 reads only its login file, to show plan usage, and never writes or deletes anything there.">
            {" "}
            · {account.folder}
          </span>
        )}
      </span>
      <span className="account-actions">
        {!kept && signIn?.window === true && (
          <button type="button" className="btn" disabled={busy} onClick={onSignIn} aria-label={`Sign in to ${account.label} (${kind})`}>
            Sign in
          </button>
        )}
        {kept ? (
          <button type="button" className="reset" onClick={onDelete} aria-label={`${own ? "Forget" : "Delete login data of"} ${account.label} (${kind})`}>
            {own ? "Forget" : "Delete login data"}
          </button>
        ) : (
          <button type="button" className="reset" onClick={onRemove} aria-label={`Remove ${account.label} (${kind})`}>
            Remove
          </button>
        )}
      </span>
      {!kept && signIn !== null && (
        <details className="small account-hint" open={hint || undefined}>
          <summary>{signIn.window ? "Or sign in by hand" : "How to sign in"}</summary>
          <p className="muted">
            {signInWhere(signIn)}, then sign in as asked. The agent keeps its login in {own ? "your folder" : "this account's folder"}. Got6 reads it only to show plan usage, and never copies or changes it.
          </p>
          <CodeBlock text={signIn.line} className="account-signin" />
        </details>
      )}
    </li>
  )
}

function KindAccountsView({ entry, usage, reload }: { entry: KindAccounts; usage: readonly AccountUsage[]; reload: () => Promise<void> }) {
  const [label, setLabel] = useState("")
  const [folderLabel, setFolderLabel] = useState("")
  const [folder, setFolder] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)
  // The account whose copy-the-line hint is opened after a window could not open.
  const [hint, setHint] = useState<string | null>(null)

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

  const addFolder = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (busy || folderLabel.trim() === "" || folder.trim() === "") return
    setBusy(true)
    if (await finish(await addFolderAccount(entry.kind, folderLabel.trim(), folder.trim()))) {
      setFolderLabel("")
      setFolder("")
    }
  }

  const signIn = async (account: AccountItem): Promise<void> => {
    setBusy(true)
    const result = await openSignIn(entry.kind, account.id)
    setBusy(false)
    if (result.ok) {
      setError(null)
      return
    }
    setError(accountErrorText(result.error))
    if (result.error !== "busy") setHint(account.id)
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

  const own = ask?.account.folder !== undefined
  const askText = ask === null ? "" : ask.action === "remove" ? removeConfirmText(ask.account.label, ask.agents, own) : own ? FORGET_TEXT : DELETE_LOGIN_TEXT
  const askButton = ask?.action === "remove" ? "Remove" : own ? "Forget" : "Delete login data"
  const defaultRings = ringsText(accountUsageFor(entry.label, usage))

  return (
    <div className="row account-kind">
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
          <span className="account-info">
            <span className="name">Default</span>
            <span className="muted small"> your usual login{defaultRings !== null ? ` · ${defaultRings}` : ""}</span>
          </span>
        </li>
        {entry.accounts.map((account) => (
          <AccountRow key={account.id} account={account} kind={entry.kind} usage={usage} kept={false} busy={busy} hint={hint === account.id} onRemove={() => void remove(account, false)} onDelete={() => undefined} onSignIn={() => void signIn(account)} />
        ))}
        {entry.kept.map((account) => (
          <AccountRow key={account.id} account={account} kind={entry.kind} usage={usage} kept busy={busy} hint={false} onRemove={() => undefined} onDelete={() => setAsk({ kind: entry.kind, account, action: "delete", agents: [] })} onSignIn={() => undefined} />
        ))}
      </ul>
      <form className="account-add" onSubmit={(event) => void add(event)}>
        <input className="field" value={label} maxLength={40} placeholder="Name, e.g. Work" aria-label={`New ${entry.label} account name`} disabled={busy} onChange={(event) => setLabel(event.target.value)} />
        <button type="submit" className="btn" disabled={busy || label.trim() === ""}>
          Add account
        </button>
      </form>
      <details className="account-existing small">
        <summary>Add an existing login folder</summary>
        <p className="muted">For a login you already keep in its own folder (its own config folder variable). Give the full path. Got6 reads only its login file, to show plan usage, and never writes there; removing the account only forgets it: the folder is never deleted.</p>
        <form className="account-add" onSubmit={(event) => void addFolder(event)}>
          <input className="field" value={folderLabel} maxLength={40} placeholder="Name, e.g. Side" aria-label={`Existing ${entry.label} account name`} disabled={busy} onChange={(event) => setFolderLabel(event.target.value)} />
          <input className="field account-path" value={folder} maxLength={1024} placeholder="Full path, e.g. ~/.claude-side" aria-label={`Existing ${entry.label} login folder`} spellCheck={false} disabled={busy} onChange={(event) => setFolder(event.target.value)} />
          <button type="submit" className="btn" disabled={busy || folderLabel.trim() === "" || folder.trim() === ""}>
            Add folder
          </button>
        </form>
      </details>
      {error !== null && (
        <div className="desc inline-error" role="alert">
          {error}
        </div>
      )}
      <div className="desc">Fallback only picks the account for a new start or a handover, never for a running agent. The default account cannot be removed.</div>
      {ask !== null && (
        <Dialog label={ask.action === "remove" ? `Remove ${ask.account.label}` : `${own ? "Forget" : "Delete login data of"} ${ask.account.label}`} size="narrow" onClose={() => setAsk(null)}>
          <div className="manage-form">
            <p>{askText}</p>
            <div className="space-panel-actions">
              <button type="button" className="btn" disabled={busy} onClick={() => void (ask.action === "remove" ? remove(ask.account, true) : wipe(ask.account))}>
                {askButton}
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

// Settings, Accounts (beta): rows in the same card as the "Multiple accounts" switch, one per agent kind, with the
// accounts and their limits, add, remove and sign-in. Nothing while the setting is off.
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
    <>
      {list.kinds.map((entry) => (
        <KindAccountsView key={entry.kind} entry={entry} usage={usage} reload={reload} />
      ))}
      <div className="row account-note">
        <div className="desc">Each added account has its own login folder in Got6's data folder, or your own folder if you added one. Codex and Antigravity use one account.</div>
      </div>
    </>
  )
}
