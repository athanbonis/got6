import { useCallback, useEffect, useId, useState } from "react"
import { fetchProviders, fetchSpaceProvider, setSpaceProvider } from "./providersApi.js"
import { loadPlaces, type PlaceView } from "./placeApi.js"
import { PlacePickerSheet } from "./PlacePickerSheet.js"
import { defaultPlaces, defaultStart } from "./placePick.js"
import { pickerOptions, providerErrorText, type ProvidersList } from "./providersView.js"

const DEFAULT = ""

// The space's API provider for new agents (beta). Shown only when a provider is on, or one is already chosen.
export function SpaceProviderSection({ spaceId, disabled }: { spaceId: string; disabled: boolean }) {
  const id = useId()
  const [list, setList] = useState<ProvidersList | null>(null)
  const [choice, setChoice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [places, setPlaces] = useState<PlaceView[] | null>(null)
  const [picking, setPicking] = useState(false)
  useEffect(() => {
    void loadPlaces().then((list) => setPlaces(list === null ? null : defaultPlaces(list)))
  }, [])
  const load = useCallback(async () => {
    const [providers, chosen] = await Promise.all([fetchProviders(), fetchSpaceProvider(spaceId)])
    setList(providers)
    setChoice(chosen)
  }, [spaceId])
  useEffect(() => {
    void load()
  }, [load])

  const options = list !== null && list.kinds.length === 0 && choice === null ? [] : pickerOptions(list, choice)
  if (options.length === 0 && choice === null) return null

  const choose = async (value: string): Promise<void> => {
    setError(null)
    const result = await setSpaceProvider(spaceId, value === DEFAULT ? null : value)
    if (!result.ok) setError(providerErrorText(result.error))
    await load()
  }
  return (
    <fieldset className="worktree-files" disabled={disabled}>
      <legend className="space-panel-title">API provider (beta)</legend>
      <label className="small" htmlFor={id}>
        New agents{" "}
        <select id={id} className="field" value={choice ?? DEFAULT} onChange={(event) => void choose(event.target.value)}>
          <option value={DEFAULT}>Normal login</option>
          {options.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
      {places !== null && (
        <div className="mp-runs-on">
          <span className="muted small">New agents start on</span>
          <button type="button" className="mp-head-chip" aria-haspopup="dialog" disabled={disabled} onClick={() => setPicking(true)}>
            <span>{places.find((place) => place.provider === choice)?.chip ?? "Normal login"}</span>
          </button>
        </div>
      )}
      {picking && places !== null && (
        <PlacePickerSheet
          mode="default"
          title={<span className="muted">New agents start on</span>}
          places={places}
          start={defaultStart(places, choice)}
          modelsFor={() => []}
          effortsFor={() => []}
          onApply={(pick) => {
            setPicking(false)
            void choose(pick.provider ?? DEFAULT)
          }}
          onClose={() => setPicking(false)}
        />
      )}
      <p className="muted small">New agents here start on this. Running agents and the lead keep theirs.</p>
      {error !== null && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  )
}
