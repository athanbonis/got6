import { useCallback, useEffect, useId, useState } from "react"
import { fetchProviders, saveProvider } from "./providersApi.js"
import { providerErrorText, type ProviderConfigView, type ProviderItem, type ProvidersList } from "./providersView.js"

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

function ProviderCard({ item, onSaved }: { item: ProviderItem; onSaved: () => Promise<void> }) {
  const id = useId()
  const [draft, setDraft] = useState<ProviderConfigView>(item.config)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const run = async (fields: Partial<ProviderConfigView>): Promise<void> => {
    setSaving(true)
    setError(null)
    const result = await saveProvider(item.id, fields)
    setSaving(false)
    if (!result.ok) setError(providerErrorText(result.error))
    await onSaved()
  }
  return (
    <fieldset className="worktree-files" disabled={saving}>
      <legend className="space-panel-title">{item.label}</legend>
      <label className="small">
        <input type="checkbox" checked={item.config.enabled} onChange={(event) => void run({ enabled: event.target.checked })} /> On
      </label>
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
    <div>
      <p className="muted small">Beta. Not tried on a real install. Run agents on OpenRouter, Amazon Bedrock or your own Anthropic-compatible address instead of your Claude login.</p>
      <p className="muted small">The key is read from the environment variable you name when an agent starts, and goes only to that agent (or to the lead, when you pick the provider for it). Got6 never saves, logs or shows it. The lead never switches to it on its own.</p>
      <p className="muted small">There are no plan usage bars for these. Cost is only an estimate from each run.</p>
      {list === null ? <p className="muted small">Loading...</p> : list.providers.map((item) => <ProviderCard key={`${item.id}-${JSON.stringify(item.config)}`} item={item} onSaved={load} />)}
    </div>
  )
}
