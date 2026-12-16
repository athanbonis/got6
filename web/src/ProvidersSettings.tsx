import { useCallback, useEffect, useId, useState } from "react"
import { fetchProviders, saveProvider } from "./providersApi.js"
import { needsSetup, providerErrorText, type ProviderConfigView, type ProviderItem, type ProvidersList } from "./providersView.js"

type ExtraField = "baseUrl" | "region" | "profile" | "model"

const FIELDS: Record<string, readonly { key: ExtraField; label: string; hint: string }[]> = {
  openrouter: [{ key: "model", label: "Model", hint: "Optional, e.g. anthropic/claude-sonnet-4.6" }],
  bedrock: [
    { key: "region", label: "Region", hint: "e.g. us-east-1" },
    { key: "profile", label: "AWS profile", hint: "Optional" },
    { key: "model", label: "Model", hint: "Optional model or inference profile id" },
  ],
  custom: [
    { key: "baseUrl", label: "Address", hint: "https://..., or http://localhost:..." },
    { key: "model", label: "Model", hint: "Optional" },
  ],
}

function keyNote(config: ProviderConfigView, present: boolean): string {
  if (config.keyEnv === "") return "No key variable named."
  return present ? "That variable has a value." : "That variable is empty or missing in Got6's environment."
}

function ProviderRow({ item, onSaved }: { item: ProviderItem; onSaved: () => Promise<void> }) {
  const id = useId()
  const [draft, setDraft] = useState<ProviderConfigView>(item.config)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [open, setOpen] = useState(needsSetup(item))
  const run = async (fields: Partial<ProviderConfigView>): Promise<void> => {
    setSaving(true)
    setError(null)
    const result = await saveProvider(item.id, fields)
    setSaving(false)
    if (!result.ok) {
      setError(providerErrorText(result.error))
      setOpen(true)
    }
    await onSaved()
  }
  return (
    <fieldset className="row provider-row" aria-labelledby={`${id}-name`} disabled={saving}>
      <span className="name" id={`${id}-name`}>{item.label}</span>
      <div className="ctl">
        <button type="button" className="sw" role="switch" aria-checked={item.config.enabled} aria-labelledby={`${id}-name`} onClick={() => void run({ enabled: !item.config.enabled })} />
      </div>
      <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className="small">Set up</summary>
        <label className="small" htmlFor={`${id}-key`}>
          Key variable name{" "}
          <input id={`${id}-key`} className="field" value={draft.keyEnv} placeholder={item.id === "bedrock" ? "Optional" : "e.g. OPENROUTER_API_KEY"} onChange={(event) => setDraft({ ...draft, keyEnv: event.target.value })} />
        </label>
        {(FIELDS[item.id] ?? []).map((field) => (
          <label key={field.key} className="small" htmlFor={`${id}-${field.key}`}>
            {field.label}{" "}
            <input id={`${id}-${field.key}`} className="field" value={draft[field.key]} placeholder={field.hint} onChange={(event) => setDraft({ ...draft, [field.key]: event.target.value })} />
          </label>
        ))}
        <p className="muted small">{keyNote(item.config, item.keyPresent)}</p>
        <button type="button" className="btn" onClick={() => void run({ keyEnv: draft.keyEnv, baseUrl: draft.baseUrl, region: draft.region, profile: draft.profile, model: draft.model })}>
          Save
        </button>
      </details>
      {error !== null && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  )
}

// API providers (beta): off by default. Got6 stores only the variable name, never a key.
export function ProvidersSettings() {
  const [list, setList] = useState<ProvidersList | null>(null)
  const load = useCallback(async () => setList(await fetchProviders()), [])
  useEffect(() => {
    void load()
  }, [load])
  return (
    <div className="providers">
      <p className="muted small">Run agents on an API you pay for instead of your Claude login. Not tried on a real install.</p>
      <p className="muted small">Got6 saves only the name of the key's variable, never the key.</p>
      {list === null ? (
        <p className="muted small">Loading...</p>
      ) : (
        <div className="card">
          {list.providers.map((item) => (
            <ProviderRow key={`${item.id}-${JSON.stringify(item.config)}`} item={item} onSaved={load} />
          ))}
        </div>
      )}
    </div>
  )
}
