import { useCallback, useEffect, useId, useRef, useState } from "react"
import { clearProviderKey, createProvider, fetchProviders, removeProvider, saveProvider, testProvider } from "./providersApi.js"
import {
  KEY_RULE,
  LOCAL_HINTS,
  PROVIDER_TYPES,
  TYPE_NAMES,
  changedFields,
  draftOf,
  fieldsFor,
  keyLine,
  plainHttpWarning,
  mergeDraft,
  needsSetup,
  newDraft,
  providerErrorText,
  removeQuestion,
  takesKey,
  testBlocked,
  type Draft,
  type FormField,
  type ProviderItem,
  type ProviderType,
  type ProvidersList,
} from "./providersView.js"

// The boxes of one entry. The key box is a password box: it is never filled in, and it is emptied once the key is sent.
function Boxes({ type, draft, onChange, idBase, hints }: { type: ProviderType; draft: Draft; onChange: (field: FormField, value: string) => void; idBase: string; hints: boolean }) {
  return (
    <>
      {fieldsFor(type).map((field) => (
        <label key={field.key} className="small" htmlFor={`${idBase}-${field.key}`}>
          {field.label}{" "}
          <input id={`${idBase}-${field.key}`} className="field" value={draft[field.key]} placeholder={field.hint} autoComplete="off" onChange={(event) => onChange(field.key, event.target.value)} />
          {hints && type === "local" && field.key === "baseUrl" && (
            <span className="provider-hints">
              {LOCAL_HINTS.map((hint) => (
                <button key={hint.name} type="button" className="btn" onClick={() => onChange("baseUrl", hint.url)}>
                  {hint.name}
                </button>
              ))}
            </span>
          )}
        </label>
      ))}
    </>
  )
}

function EnvBox({ draft, onChange, idBase, type }: { draft: Draft; onChange: (field: FormField, value: string) => void; idBase: string; type: ProviderType }) {
  return (
    <details className="provider-advanced" open={draft.keyEnv !== ""}>
      <summary className="small">Advanced: use a variable instead</summary>
      <label className="small" htmlFor={`${idBase}-keyEnv`}>
        Key variable name{" "}
        <input id={`${idBase}-keyEnv`} className="field" value={draft.keyEnv} autoComplete="off" placeholder={type === "bedrock" ? "Optional" : "e.g. OPENROUTER_API_KEY"} onChange={(event) => onChange("keyEnv", event.target.value)} />
      </label>
      {type !== "bedrock" && <p className="muted small">{KEY_RULE}</p>}
    </details>
  )
}

// The key box of an entry. What is pasted here is sent by the entry's one Save, with the other fields.
function KeyBox({ item, idBase, value, onChange, address, keyEnv, onDone, onError }: { item: ProviderItem; idBase: string; value: string; onChange: (key: string) => void; address: string; keyEnv: string; onDone: () => Promise<void>; onError: (text: string | null) => void }) {
  const [busy, setBusy] = useState(false)
  const warning = plainHttpWarning(address, item.keySet || value !== "" || keyEnv.trim() !== "")
  const clear = async (): Promise<void> => {
    setBusy(true)
    onError(null)
    const result = await clearProviderKey(item.id)
    setBusy(false)
    if (!result.ok) onError(providerErrorText(result.error))
    await onDone()
  }
  return (
    <div className="provider-key">
      <label className="small" htmlFor={`${idBase}-key`}>
        {item.keySet ? "Replace the key" : "API key"}
        <input id={`${idBase}-key`} className="field" type="password" autoComplete="off" spellCheck={false} value={value} placeholder={item.keySet ? "Paste a new key" : "Paste the key"} onChange={(event) => onChange(event.target.value)} />
      </label>
      <p className="muted small">{keyLine(item)}</p>
      {warning !== null && <p className="small provider-warn">{warning}</p>}
      {item.keySet && (
        <div className="provider-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => void clear()}>
            Remove key
          </button>
        </div>
      )}
    </div>
  )
}

function TestBox({ item, dirty, onPick }: { item: ProviderItem; dirty: boolean; onPick: (model: string) => void }) {
  const [line, setLine] = useState<{ ok: boolean; text: string; models: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const run = async (): Promise<void> => {
    setBusy(true)
    setLine(null)
    const result = await testProvider(item.id)
    setBusy(false)
    setLine(result.ok ? result.answer : { ok: false, text: providerErrorText(result.error), models: [] })
  }
  const blocked = testBlocked(item)
  return (
    <>
      <button type="button" className="btn" disabled={busy || dirty || blocked !== null} onClick={() => void run()}>
        {busy ? "Testing..." : "Test"}
      </button>
      {dirty ? <span className="muted small">Save first.</span> : blocked !== null && <span className="muted small">{blocked}</span>}
      <div className="provider-test">
        <p className={line !== null && !line.ok ? "inline-error small" : "muted small"} role="status" aria-live="polite">
          {line === null ? "" : line.text}
        </p>
        {line !== null && line.ok && line.models.length > 0 && (
          <span className="provider-hints">
            {line.models.slice(0, 6).map((model) => (
              <button key={model} type="button" className="btn" onClick={() => onPick(model)}>
                {model}
              </button>
            ))}
          </span>
        )}
      </div>
    </>
  )
}

function ProviderRow({ item, onSaved }: { item: ProviderItem; onSaved: () => Promise<void> }) {
  const id = useId()
  const saved = draftOf(item)
  const before = useRef(saved)
  const [draft, setDraft] = useState<Draft>(saved)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [open, setOpen] = useState(needsSetup(item))
  const [asking, setAsking] = useState(false)
  const savedText = JSON.stringify(saved)
  // A refresh moves the boxes nobody has typed in; the ones being typed in stay.
  useEffect(() => {
    setDraft((now) => mergeDraft(before.current, now, JSON.parse(savedText) as Draft))
    before.current = JSON.parse(savedText) as Draft
  }, [savedText])
  const [key, setKey] = useState("")
  const patch = changedFields(saved, draft)
  const dirty = patch !== null || key !== ""
  // Saves the changed fields and a pasted key together. The switch sends only its own field and leaves a pasted key in the box.
  const run = async (fields: Parameters<typeof saveProvider>[1], withKey: string): Promise<void> => {
    setSaving(true)
    setError(null)
    setNote(null)
    const result = await saveProvider(item.id, fields, withKey)
    setSaving(false)
    if (!result.ok) {
      setError(providerErrorText(result.error))
      setOpen(true)
    } else {
      if (withKey !== "") setKey("")
      if (result.keyCleared) setNote("The saved key was removed because the address changed. Paste it again.")
    }
    await onSaved()
  }
  const remove = async (): Promise<void> => {
    setSaving(true)
    const result = await removeProvider(item.id)
    setSaving(false)
    if (!result.ok) setError(providerErrorText(result.error))
    setAsking(false)
    await onSaved()
  }
  const change = (field: FormField, value: string): void => setDraft((now) => ({ ...now, [field]: value }))
  return (
    <fieldset className="row provider-row" aria-labelledby={`${id}-name`} disabled={saving}>
      <span className="name" id={`${id}-name`}>
        {item.shown}
        <span className="muted small provider-type">{TYPE_NAMES[item.type]}</span>
      </span>
      <div className="ctl">
        <button type="button" className="sw" role="switch" aria-checked={item.config.enabled} aria-labelledby={`${id}-name`} onClick={() => void run({ enabled: !item.config.enabled }, "")} />
      </div>
      <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className="small">Set up</summary>
        <Boxes type={item.type} draft={draft} onChange={change} idBase={id} hints />
        {takesKey(item.type) && <KeyBox item={item} idBase={id} value={key} onChange={setKey} address={draft.baseUrl} keyEnv={draft.keyEnv} onDone={onSaved} onError={setError} />}
        <EnvBox draft={draft} onChange={change} idBase={id} type={item.type} />
        <div className="provider-actions">
          <button type="button" className="btn" disabled={!dirty} onClick={() => void run(patch ?? {}, takesKey(item.type) ? key : "")}>
            Save
          </button>
          {item.type !== "bedrock" && <TestBox item={item} dirty={dirty} onPick={(model) => change("model", model)} />}
          {!asking && (
            <button type="button" className="btn" onClick={() => setAsking(true)}>
              Remove
            </button>
          )}
        </div>
        {note !== null && <p className="muted small">{note}</p>}
        {asking && (
          <div className="provider-actions">
            <p className="small">{removeQuestion(item)}</p>
            <button type="button" className="btn" onClick={() => void remove()}>
              Yes, remove
            </button>
            <button type="button" className="btn" onClick={() => setAsking(false)}>
              Keep it
            </button>
          </div>
        )}
      </details>
      {error !== null && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  )
}

function AddForm({ onAdded, onCancel }: { onAdded: () => Promise<void>; onCancel: () => void }) {
  const id = useId()
  const [type, setType] = useState<ProviderType>("openrouter")
  // One set of boxes per type: switching away and back loses nothing.
  const [drafts, setDrafts] = useState<Record<ProviderType, Draft>>({ openrouter: newDraft("openrouter"), bedrock: newDraft("bedrock"), "anthropic-compatible": newDraft("anthropic-compatible"), local: newDraft("local") })
  const draft = drafts[type]
  const setDraft = (change: (now: Draft) => Draft): void => setDrafts((all) => ({ ...all, [type]: change(all[type]) }))
  const [key, setKey] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const add = async (): Promise<void> => {
    setSaving(true)
    setError(null)
    const result = await createProvider(type, draft, takesKey(type) ? key : "")
    setSaving(false)
    if (!result.ok) {
      setError(providerErrorText(result.error))
      return
    }
    setKey("")
    await onAdded()
  }
  return (
    <fieldset className="row provider-row provider-add" disabled={saving}>
      <span className="name">Add an API</span>
      <details open>
        <summary className="small">New</summary>
        <label className="small" htmlFor={`${id}-type`}>
          Type{" "}
          <select id={`${id}-type`} className="field" value={type} onChange={(event) => setType(event.target.value as ProviderType)}>
            {PROVIDER_TYPES.map((one) => (
              <option key={one} value={one}>
                {TYPE_NAMES[one]}
              </option>
            ))}
          </select>
        </label>
        <Boxes type={type} draft={draft} onChange={(field, value) => setDraft((now) => ({ ...now, [field]: value }))} idBase={id} hints />
        {takesKey(type) && (
          <label className="small" htmlFor={`${id}-key`}>
            API key
            <input id={`${id}-key`} className="field" type="password" autoComplete="off" spellCheck={false} value={key} placeholder={type === "local" ? "Only if the server wants one" : "Paste the key"} onChange={(event) => setKey(event.target.value)} />
          </label>
        )}
        <EnvBox draft={draft} onChange={(field, value) => setDraft((now) => ({ ...now, [field]: value }))} idBase={id} type={type} />
        {error !== null && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
        <div className="provider-actions">
          <button type="button" className="btn" onClick={() => void add()}>
            Add
          </button>
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </details>
    </fieldset>
  )
}

// API providers (beta): a list of named entries, off until switched on. A pasted key is kept by Got6 in its own file and is never shown again.
export function ProvidersSettings() {
  const [list, setList] = useState<ProvidersList | null>(null)
  const [failed, setFailed] = useState(false)
  const [adding, setAdding] = useState(false)
  // A failed refresh keeps the last list on screen (and what is half typed in it).
  const load = useCallback(async () => {
    const next = await fetchProviders()
    if (next === null) setFailed(true)
    else {
      setList(next)
      setFailed(false)
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  return (
    <div className="providers">
      <p className="muted small">Run agents on an API you pay for, or on a model on this computer, instead of your Claude login. Not tried on a real install.</p>
      <p className="muted small">A key you paste is kept in a private file in Got6's folder. It is never shown again, only its last 4 characters.</p>
      {failed && (
        <p className="inline-error" role="alert">
          {list === null ? "Could not load your APIs." : "Could not refresh the list."}{" "}
          <button type="button" className="btn" onClick={() => void load()}>
            Try again
          </button>
        </p>
      )}
      {list === null ? (
        failed ? null : <p className="muted small">Loading...</p>
      ) : (
        <div className="card">
          {list.providers.map((item) => (
            <ProviderRow key={item.id} item={item} onSaved={load} />
          ))}
          {adding ? (
            <AddForm
              onAdded={async () => {
                setAdding(false)
                await load()
              }}
              onCancel={() => setAdding(false)}
            />
          ) : (
            <div className="row provider-row">
              <button type="button" className="btn" onClick={() => setAdding(true)}>
                Add an API
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
