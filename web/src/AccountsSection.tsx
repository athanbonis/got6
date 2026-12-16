import { useCallback, useEffect, useRef, useState, type FormEvent } from "react"
import type { AccountStatus, FoundFolder } from "../../src/shared/accounts.js"
import type { AccountUsage } from "../../src/shared/types.js"
import { addAccount, addFolderAccount, deleteLoginData, fetchAccounts, fetchAccountStatuses, fetchBrowserSignIn, fetchFoundFolders, fetchFoundStatus, openSignIn, removeAccount, setAccountFallback, setDefaultAccount, startBrowserSignIn, type AccountResult, type LoginState } from "./accountsApi.js"
import { accountErrorText, accountUsageFor, DELETE_LOGIN_TEXT, foundFolderText, FORGET_TEXT, removeConfirmText, ringsText, safeSignInLink, sameLoginNotes, signInWhere, statusText, usageNoteFor, type AccountItem, type AccountsList, type KindAccounts, type KindStatuses } from "./accountsView.js"
import { CodeBlock } from "./CodeBlock.js"
import { Dialog } from "./Dialog.js"
import { HOST_ONLY_TIP, useOnHost } from "./onHost.js"

type Ask = { kind: string; account: AccountItem; action: "remove" | "delete"; agents: string[] }
// A browser sign-in the page started: the link is kept only here, for "Open the sign-in page again".
type Login = { state: LoginState; url: string | null; error?: string }

const LOGIN_POLL_MS = 2000
const STATUS_POLL_MS = 60_000

function LoginLine({ login, terminal, onTerminal }: { login: Login | undefined; terminal: boolean; onTerminal: () => void }) {
  if (login === undefined || login.state === "none") return null
  if (login.state === "done") return <p className="small account-login">Signed in.</p>
  if (login.state === "waiting") {
    const link = safeSignInLink(login.url)
    return (
      <p className="small muted account-login" role="status">
        Waiting for you in the browser…{" "}
        {link !== null && (
          <a href={link} target="_blank" rel="noopener noreferrer">
            Open the sign-in page again
          </a>
        )}
      </p>
    )
  }
  return (
    <p className="small account-login" role="alert">
      {accountErrorText(login.error === "timeout" ? "timeout" : "login_failed")}{" "}
      {terminal && (
        <button type="button" className="reset" onClick={onTerminal}>
          Sign in in a terminal
        </button>
      )}
    </p>
  )
}

function MakeDefault({ name, kind, busy, onMakeDefault }: { name: string; kind: string; busy: boolean; onMakeDefault: () => void }) {
  return (
    <button type="button" className="reset" disabled={busy} onClick={onMakeDefault} aria-label={`Make ${name} the default for ${kind}`}>
      Make default
    </button>
  )
}

function AccountRow({ account, kind, usage, kept, busy, hint, status, login, isDefault, onMakeDefault, onRemove, onDelete, onSignIn, onBrowserSignIn }: { account: AccountItem; kind: string; usage: readonly AccountUsage[]; kept: boolean; busy: boolean; hint: boolean; status?: AccountStatus | null; login?: Login; isDefault: boolean; onMakeDefault: () => void; onRemove: () => void; onDelete: () => void; onSignIn: () => void; onBrowserSignIn: () => void }) {
  const usageNote = usageNoteFor(status)
  const rings = usageNote ?? ringsText(accountUsageFor(account.owner, usage))
  const own = account.folder !== undefined
  const signIn = account.signIn
  const who = kept ? null : statusText(status)
  const browser = signIn?.browser === true
  const waiting = login?.state === "waiting"
  // Signing in and login folders are for the PC only (docs/invariants.md, 17).
  const onHost = useOnHost()
  return (
    <li className="account-row">
      <span className="account-info">
        <span className="name">{account.label}</span>
        {!kept && isDefault && <span className="account-default-badge">Default</span>}
        {kept && <span className="muted small"> {own ? "removed, your folder is left as is" : "removed, login folder kept"}</span>}
        {who !== null && <span className="muted small"> · {who}</span>}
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
        {!kept && !isDefault && <MakeDefault name={account.label} kind={kind} busy={busy} onMakeDefault={onMakeDefault} />}
        {!kept && onHost && browser && (
          <button type="button" className="btn" disabled={busy || waiting} onClick={onBrowserSignIn} aria-label={`Sign in to ${account.label} (${kind}) in the browser`}>
            Sign in
          </button>
        )}
        {!kept && onHost && signIn?.window === true && (
          <button type="button" className={browser ? "reset" : "btn"} disabled={busy} onClick={onSignIn} aria-label={`Sign in to ${account.label} (${kind}) in a terminal`}>
            {browser ? "Sign in in a terminal" : "Sign in"}
          </button>
        )}
        {kept ? (
          <button type="button" className="reset" disabled={!onHost} title={onHost ? undefined : HOST_ONLY_TIP} onClick={onDelete} aria-label={`${own ? "Forget" : "Delete login data of"} ${account.label} (${kind})`}>
            {own ? "Forget" : "Delete login data"}
          </button>
        ) : (
          <button type="button" className="reset" onClick={onRemove} aria-label={`Remove ${account.label} (${kind})`}>
            Remove
          </button>
        )}
      </span>
      {!kept && <LoginLine login={login} terminal={signIn?.window === true} onTerminal={onSignIn} />}
      {!kept && onHost && signIn !== null && (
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

function KindAccountsView({ entry, usage, reload, statuses, reloadStatuses }: { entry: KindAccounts; usage: readonly AccountUsage[]; reload: () => Promise<void>; statuses: KindStatuses | undefined; reloadStatuses: () => Promise<void> }) {
  const [label, setLabel] = useState("")
  const [folderLabel, setFolderLabel] = useState("")
  const [folder, setFolder] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)
  // The account whose copy-the-line hint is opened after a window could not open.
  const [hint, setHint] = useState<string | null>(null)
  const [logins, setLogins] = useState<Record<string, Login>>({})
  const [found, setFound] = useState<FoundFolder[] | null>(null)
  const [foundStatus, setFoundStatus] = useState<Record<string, AccountStatus | null>>({})
  const onHost = useOnHost()
  const nameField = useRef<HTMLInputElement>(null)
  const setLogin = (id: string, login: Login): void => setLogins((all) => ({ ...all, [id]: login }))

  // While a browser sign-in waits, its state is asked for every 2 seconds; a finished one refreshes who is signed in.
  const waitingIds = Object.entries(logins)
    .filter(([, login]) => login.state === "waiting")
    .map(([id]) => id)
    .join(",")
  useEffect(() => {
    if (waitingIds === "") return
    const timer = setInterval(() => {
      for (const id of waitingIds.split(",")) {
        void fetchBrowserSignIn(entry.kind, id).then((found) => {
          if (found === null || found.state === "waiting") return
          setLogins((all) => (all[id] === undefined ? all : { ...all, [id]: { ...all[id], state: found.state, url: null, ...(found.error === undefined ? {} : { error: found.error }) } }))
          if (found.state === "done") void reloadStatuses()
        })
      }
    }, LOGIN_POLL_MS)
    return () => clearInterval(timer)
  }, [waitingIds, entry.kind, reloadStatuses])

  const browserSignIn = async (account: AccountItem): Promise<void> => {
    setError(null)
    setLogin(account.id, { state: "waiting", url: null })
    const result = await startBrowserSignIn(entry.kind, account.id)
    if (!result.ok) {
      if (result.error === "busy") return
      setLogin(account.id, { state: "failed", url: null, error: result.error })
      setError(accountErrorText(result.error))
      return
    }
    setLogin(account.id, { state: result.state, url: result.url })
    if (result.state === "done") void reloadStatuses()
  }

  // Found login folders, listed by name when the owner opens "Add an existing login folder".
  const loadFound = async (): Promise<void> => {
    const list = await fetchFoundFolders(entry.kind)
    setFound(list)
    for (const one of list) void fetchFoundStatus(entry.kind, one.name).then((status) => setFoundStatus((all) => ({ ...all, [one.name]: status })))
  }
  const pickFound = (one: FoundFolder): void => {
    setFolderLabel(one.label)
    setFolder(one.folder)
    nameField.current?.focus()
  }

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
      void loadFound()
      void reloadStatuses()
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
  const defaultNote = usageNoteFor(statuses?.default)
  const defaultRings = defaultNote ?? ringsText(accountUsageFor(entry.label, usage))
  const defaultWho = statusText(statuses?.default)
  const defaultId = entry.defaultId ?? null
  const usualIsDefault = defaultId === null || !entry.accounts.some((a) => a.id === defaultId)
  const makeDefault = async (id: string | null): Promise<void> => {
    setBusy(true)
    await finish(await setDefaultAccount(entry.kind, id))
  }
  const sameNotes = sameLoginNotes([{ label: "Usual login", status: statuses?.default }, ...entry.accounts.map((a) => ({ label: a.label, status: statuses?.accounts[a.id] }))])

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
            <span className="name">Usual login</span>
            {usualIsDefault && <span className="account-default-badge">Default</span>}
            <span className="muted small">
              {defaultWho !== null ? ` · ${defaultWho}` : ""}
              {defaultRings !== null ? ` · ${defaultRings}` : ""}
            </span>
          </span>
          {!usualIsDefault && (
            <span className="account-actions">
              <MakeDefault name="Usual login" kind={entry.label} busy={busy} onMakeDefault={() => void makeDefault(null)} />
            </span>
          )}
        </li>
        {entry.accounts.map((account) => (
          <AccountRow key={account.id} account={account} kind={entry.kind} usage={usage} kept={false} busy={busy} isDefault={defaultId === account.id} onMakeDefault={() => void makeDefault(account.id)} hint={hint === account.id} status={statuses?.accounts[account.id]} {...(logins[account.id] ? { login: logins[account.id] } : {})} onRemove={() => void remove(account, false)} onDelete={() => undefined} onSignIn={() => void signIn(account)} onBrowserSignIn={() => void browserSignIn(account)} />
        ))}
        {entry.kept.map((account) => (
          <AccountRow key={account.id} account={account} kind={entry.kind} usage={usage} kept busy={busy} isDefault={false} onMakeDefault={() => undefined} hint={false} onRemove={() => undefined} onDelete={() => setAsk({ kind: entry.kind, account, action: "delete", agents: [] })} onSignIn={() => undefined} onBrowserSignIn={() => undefined} />
        ))}
      </ul>
      {sameNotes.map((note) => (
        <div key={note} className="desc account-same">
          {note}
        </div>
      ))}
      {entry.note !== undefined && <div className="desc account-same">{entry.note}</div>}
      <form className="account-add" onSubmit={(event) => void add(event)}>
        <input className="field" value={label} maxLength={40} placeholder="Name, e.g. Work" aria-label={`New ${entry.label} account name`} disabled={busy} onChange={(event) => setLabel(event.target.value)} />
        <button type="submit" className="btn" disabled={busy || label.trim() === ""}>
          Add account
        </button>
      </form>
      {onHost && <details className="account-existing small" onToggle={(event) => void ((event.currentTarget as HTMLDetailsElement).open && loadFound())}>
        <summary>Add an existing login folder</summary>
        {found !== null && found.length > 0 && (
          <ul className="account-found">
            {found.map((one) => {
              const who = statusText(foundStatus[one.name])
              return (
                <li key={one.name}>
                  Found {foundFolderText(one)}
                  {who !== null && <span className="muted"> · {who}</span>} ·{" "}
                  <button type="button" className="reset" disabled={busy} onClick={() => pickFound(one)} aria-label={`Add ${foundFolderText(one)}`}>
                    Add
                  </button>
                </li>
              )
            })}
          </ul>
        )}
        <p className="muted">For a login you already keep in its own folder (its own config folder variable). Give the full path. Got6 reads only its login file, to show plan usage, and never writes there; removing the account only forgets it: the folder is never deleted.</p>
        {entry.note !== undefined && <div className="desc account-same">{entry.note}</div>}
      <form className="account-add" onSubmit={(event) => void addFolder(event)}>
          <input ref={nameField} className="field" value={folderLabel} maxLength={40} placeholder="Name, e.g. Side" aria-label={`Existing ${entry.label} account name`} disabled={busy} onChange={(event) => setFolderLabel(event.target.value)} />
          <input className="field account-path" value={folder} maxLength={1024} placeholder="Full path, e.g. ~/.claude-side" aria-label={`Existing ${entry.label} login folder`} spellCheck={false} disabled={busy} onChange={(event) => setFolder(event.target.value)} />
          <button type="submit" className="btn" disabled={busy || folderLabel.trim() === "" || folder.trim() === ""}>
            Add folder
          </button>
        </form>
      </details>}
      {error !== null && (
        <div className="desc inline-error" role="alert">
          {error}
        </div>
      )}
      <div className="desc">Fallback only picks the account for a new start or a handover, never for a running agent. The usual login cannot be removed. The default is where new agents and the lead's next session start when neither the agent nor its space picks one; running agents keep theirs.</div>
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
  const [statuses, setStatuses] = useState<Record<string, KindStatuses>>({})
  const reload = useCallback(async () => {
    setList(await fetchAccounts())
  }, [])
  // Who is signed in: when the page opens and once a minute (the server reads each folder at most once a minute).
  const reloadStatuses = useCallback(async () => {
    setStatuses(await fetchAccountStatuses())
  }, [])
  useEffect(() => {
    void reload()
    const timer = setInterval(() => void reload(), 5000)
    return () => clearInterval(timer)
  }, [reload])
  const onHost = useOnHost()
  // The PC only: another device is refused.
  const enabled = list?.enabled === true && onHost
  useEffect(() => {
    if (!enabled) return
    void reloadStatuses()
    const timer = setInterval(() => void reloadStatuses(), STATUS_POLL_MS)
    return () => clearInterval(timer)
  }, [enabled, reloadStatuses])

  if (list === null || !list.enabled || list.kinds.length === 0) return null
  return (
    <>
      {list.kinds.map((entry) => (
        <KindAccountsView key={entry.kind} entry={entry} usage={usage} reload={reload} statuses={statuses[entry.kind]} reloadStatuses={reloadStatuses} />
      ))}
      <div className="row account-note">
        <div className="desc">Each added account has its own login folder in Got6's data folder, or your own folder if you added one. Agents not listed here use one account.{onHost ? "" : " Signing in and login folders: only on the PC."}</div>
      </div>
    </>
  )
}
