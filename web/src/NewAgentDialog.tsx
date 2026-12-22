import { useEffect, useId, useState, type FormEvent } from "react"
import { isBranchSafeName } from "../../src/shared/agentName.js"
import { type Agent, type Message, type ModelOption, type Space } from "../../src/shared/types.js"
import { defaultAgentKind, INSTALL_HELP_URL, kindChoices } from "./agentKind.js"
import { randomAgentName } from "./randomName.js"
import { startAgent } from "./api.js"
import { fetchAccounts, setAgentAccount } from "./accountsApi.js"
import { pickableKinds, type KindAccounts } from "./accountsView.js"
import { fetchProviders } from "./providersApi.js"
import { pickableProviders, type ProvidersList } from "./providersView.js"
import { startsInLabel } from "./commands.js"
import { newAgentNameError } from "./derive.js"
import { Dialog } from "./Dialog.js"
import { loadPlaces, type PlaceView } from "./placeApi.js"
import { PlacePickerSheet } from "./PlacePickerSheet.js"
import { newAgentPick, placeLabelOf } from "./placePick.js"
import { START_ERROR_TEXT as ERRORS } from "./startErrors.js"
import { readOwnWorktree, saveOwnWorktree, startsInText, worktreeHint, worktreeMode } from "./worktree.js"

// Passes no model or effort, so the agent starts with its own default.
const DEFAULT_CHOICE = ""

interface NewAgentDialogProps {
  space: Space
  initialName: string
  members: Agent[]
  messages: Message[]
  modelsFor: (agentType: string) => readonly ModelOption[]
  effortsFor: (agentType: string) => readonly ModelOption[]
  // Kind labels, the kinds that can start on this machine, and those still in beta. Every kind is listed; only installed ones can be picked.
  kinds: Readonly<Record<string, string>>
  startKinds: readonly string[]
  betaKinds: readonly string[]
  onBusy: (busy: boolean) => void
  onStarted: (name: string) => void
  onClose: () => void
}

export function NewAgentDialog({ space, initialName, members, messages, modelsFor, effortsFor, kinds, startKinds, betaKinds, onBusy, onStarted, onClose }: NewAgentDialogProps) {
  const id = useId()
  const takenNames = (): string[] => members.map((agent) => agent.name)
  // A random name is filled in, so nobody has to type one; it stays editable.
  const [name, setName] = useState(() => initialName.trim() || randomAgentName(takenNames()))
  const [kind, setKind] = useState(() => defaultAgentKind(space.id, messages, startKinds))
  const [ownWorktree, setOwnWorktree] = useState(readOwnWorktree)
  const [model, setModel] = useState(DEFAULT_CHOICE)
  const [effort, setEffort] = useState(DEFAULT_CHOICE)
  const [lead, setLead] = useState(true)
  const [starting, setStarting] = useState(false)
  // Multiple accounts (beta): the kinds that have added accounts; "" means the space's own.
  const [accountKinds, setAccountKinds] = useState<KindAccounts[]>([])
  const [account, setAccount] = useState("")
  // API providers (beta): "" means the space's own.
  const [providerList, setProviderList] = useState<ProvidersList | null>(null)
  const [provider, setProvider] = useState("")
  useEffect(() => {
    void fetchAccounts().then((list) => setAccountKinds(pickableKinds(list)))
    void fetchProviders().then(setProviderList)
  }, [])
  const accounts = accountKinds.find((entry) => entry.kind === kind)?.accounts ?? []
  const chosenAccount = accounts.find((entry) => entry.id === account)?.id ?? null
  const providers = pickableProviders(providerList, kind)
  const chosenProvider = providers.find((entry) => entry.id === provider)?.id ?? null
  const [error, setError] = useState<string | null>(null)
  // The places "Runs on" offers; loaded once, null until then or when unreadable.
  const [places, setPlaces] = useState<PlaceView[] | null>(null)
  const [picking, setPicking] = useState(false)
  useEffect(() => {
    void loadPlaces().then(setPlaces)
  }, [])
  // Fixed when the dialog opens, so a later poll never changes what it says.
  const [home] = useState(() => startsInLabel(space))
  const mode = worktreeMode(space, kind)
  const worktree = mode === "always" || (mode === "optional" && ownWorktree)
  const models = modelsFor(kind)
  const chosenModel = models.find((option) => option.id === model)?.id ?? null
  const efforts = effortsFor(kind)
  const chosenEffort = efforts.find((option) => option.id === effort)?.id ?? null

  const close = (): void => {
    if (!starting) onClose()
  }

  const here = { kind, provider: chosenProvider, model: chosenModel, effort: chosenEffort }
  if (picking && places !== null) {
    return (
      <PlacePickerSheet
        mode="new"
        title={<><b>{name.trim() || "New agent"}</b> <span className="muted">runs on</span></>}
        places={places}
        start={here}
        modelsFor={modelsFor}
        effortsFor={effortsFor}
        onApply={(pick) => {
          const next = newAgentPick(pick, modelsFor(pick.kind), effortsFor(pick.kind))
          setKind(next.kind)
          setProvider(next.provider ?? "")
          setModel(next.model ?? DEFAULT_CHOICE)
          setEffort(next.effort ?? DEFAULT_CHOICE)
          setPicking(false)
        }}
        onClose={() => setPicking(false)}
      />
    )
  }

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (starting) return
    const invalid = newAgentNameError(name, members)
    if (invalid) return setError(ERRORS[invalid])
    if (worktree && !isBranchSafeName(name.trim())) return setError(ERRORS.bad_name)
    setStarting(true)
    onBusy(true)
    const result = await startAgent(space.id, name.trim(), kind, worktree, chosenModel, lead, null, chosenEffort, chosenProvider)
    setStarting(false)
    onBusy(false)
    if (!result.ok) return setError(ERRORS[result.error])
    // Allowed before its first run only; a refusal leaves the space's account.
    if (chosenAccount !== null && result.paneId !== null) await setAgentAccount(result.paneId, chosenAccount)
    onStarted(name.trim())
  }

  const errorId = `${id}-error`
  return (
    <Dialog label={`New agent in ${space.label}`} size="wide" onClose={close}>
      <form className="manage-form" onSubmit={(event) => void submit(event)}>
        <h2 className="dialog-title">New agent in {space.label}</h2>
        <label htmlFor={`${id}-name`}>Name</label>
        <input
          id={`${id}-name`}
          className="field"
          value={name}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          readOnly={starting}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) => {
            setName(event.target.value)
            setError(null)
          }}
        />
        <button type="button" className="btn new-name" disabled={starting} onClick={() => { setName(randomAgentName([...takenNames(), name])); setError(null) }}>
          Another name
        </button>
        <p className="muted small">{startsInText(home, mode)}</p>
        {places !== null && (
          <div className="mp-runs-on">
            <span className="muted small">Runs on</span>
            <button type="button" className="mp-head-chip" aria-haspopup="dialog" disabled={starting} onClick={() => setPicking(true)}>
              <span>{placeLabelOf(places, here, modelsFor(kind), effortsFor(kind))}</span>
            </button>
          </div>
        )}
        {mode === "always" && <p className="muted small folder">{worktreeHint(name)}</p>}
        {mode === "optional" && (
          <>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={ownWorktree}
                disabled={starting}
                aria-describedby={`${id}-worktree`}
                onChange={(event) => {
                  setOwnWorktree(event.target.checked)
                  saveOwnWorktree(event.target.checked)
                  setError(null)
                }}
              />
              Own worktree
            </label>
            <p id={`${id}-worktree`} className="muted small folder">
              {worktreeHint(name)}
            </p>
          </>
        )}
        <label className="checkbox">
          <input type="checkbox" checked={lead} disabled={starting} aria-describedby={`${id}-lead`} onChange={(event) => setLead(event.target.checked)} />
          Lead with sub-agents
        </label>
        <p id={`${id}-lead`} className="muted small folder">
          Hands parts of the work to sub-agents. You can switch it off later.
        </p>
        <fieldset className="kind-choices">
          <legend>Agent</legend>
          {kindChoices(kinds, startKinds, betaKinds).map((choice) => (
            <div key={choice.kind} className={choice.installed ? "kind-choice" : "kind-choice not-installed"}>
              <label className="checkbox">
                <input type="radio" name={`${id}-kind`} value={choice.kind} checked={kind === choice.kind} disabled={starting || !choice.installed} onChange={() => setKind(choice.kind)} />
                {choice.label}
                {choice.beta && <span className="muted small">beta</span>}
              </label>
              {!choice.installed && (
                <span className="muted small">
                  Not installed ·{" "}
                  <a className="text-link" href={INSTALL_HELP_URL} target="_blank" rel="noopener noreferrer">
                    How to install
                  </a>
                </span>
              )}
            </div>
          ))}
        </fieldset>
        {accounts.length > 0 && (
          <>
            <label htmlFor={`${id}-account`}>Account</label>
            <select id={`${id}-account`} className="field" value={chosenAccount ?? ""} disabled={starting} onChange={(event) => setAccount(event.target.value)}>
              <option value="">Project default</option>
              {accounts.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
            </select>
          </>
        )}
        {providers.length > 0 && (
          <>
            <label htmlFor={`${id}-provider`}>API provider (beta)</label>
            <select id={`${id}-provider`} className="field" value={chosenProvider ?? ""} disabled={starting} onChange={(event) => setProvider(event.target.value)}>
              <option value="">Project default</option>
              {providers.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.shown}
                </option>
              ))}
            </select>
          </>
        )}
        {models.length > 0 && (
          <>
            <label htmlFor={`${id}-model`}>Model</label>
            <select id={`${id}-model`} className="field" value={chosenModel ?? DEFAULT_CHOICE} disabled={starting} onChange={(event) => setModel(event.target.value)}>
              <option value={DEFAULT_CHOICE}>Default</option>
              {models.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </>
        )}
        {efforts.length > 0 && (
          <>
            <label htmlFor={`${id}-effort`}>Effort</label>
            <select id={`${id}-effort`} className="field" value={chosenEffort ?? DEFAULT_CHOICE} disabled={starting} onChange={(event) => setEffort(event.target.value)}>
              <option value={DEFAULT_CHOICE}>Default</option>
              {efforts.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </>
        )}
        {error && (
          <p className="inline-error" id={errorId} role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="submit" className="btn" disabled={starting || !startKinds.includes(kind)}>
            {starting ? "Starting…" : "Start"}
          </button>
          <button type="button" className="btn" disabled={starting} onClick={close}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  )
}
