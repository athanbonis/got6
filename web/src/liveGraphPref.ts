import { useEffect, useSyncExternalStore } from "react"
import { SETTING_DEFAULTS, type SettingId, type SettingsView } from "../../src/shared/got6Settings.js"
import { fetchSettings, saveSetting } from "./settingsApi.js"
import { onSettingsView } from "./settingsFeed.js"

// The Live graph's choices:
//   useLiveBackground / useLiveOnBattery: the faint graph behind Lead's chat, kept in the saved Got6 settings.
//   readActivityMode / writeActivityMode: the Activity page's tab, Live, List, Usage or Jobs (Live by default, per browser).

export type ActivityMode = "live" | "list" | "usage" | "jobs"
const MODES: readonly ActivityMode[] = ["live", "list", "usage", "jobs"]

const BACKGROUND_KEY = "got6:liveBackground"
const BATTERY_KEY = "got6:liveOnBattery"
const MODE_KEY = "got6:activityMode"

type Store = Pick<Storage, "getItem" | "setItem">

function defaultStore(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

// The two Live background choices now live in the saved Got6 settings (liveBackground, liveOnBattery), so they follow
// the owner to a new browser or port. This page keeps the last value it saw; the old per-browser keys are only read
// once, to move an earlier choice into the settings.
interface LivePrefs {
  background: boolean
  onBattery: boolean
}

let prefs: LivePrefs = { background: SETTING_DEFAULTS.liveBackground === true, onBattery: SETTING_DEFAULTS.liveOnBattery === true }
const listeners = new Set<() => void>()

export function livePrefs(): LivePrefs {
  return prefs
}

export function setLivePrefs(next: Partial<LivePrefs>): void {
  const merged = { ...prefs, ...next }
  if (merged.background === prefs.background && merged.onBattery === prefs.onBattery) return
  prefs = merged
  for (const listener of listeners) listener()
}

export function feedLivePrefs(view: SettingsView): void {
  const found = (id: SettingId): boolean | undefined => {
    const value = view.settings.find((setting) => setting.id === id)?.value
    return typeof value === "boolean" ? value : undefined
  }
  const background = found("liveBackground")
  const onBattery = found("liveOnBattery")
  setLivePrefs({ ...(background === undefined ? {} : { background }), ...(onBattery === undefined ? {} : { onBattery }) })
}

onSettingsView(feedLivePrefs)

// The earlier per-browser choices, if this browser still holds any.
export function legacyLivePrefs(store: Store | null = defaultStore()): Partial<Record<"liveBackground" | "liveOnBattery", boolean>> {
  const found: Partial<Record<"liveBackground" | "liveOnBattery", boolean>> = {}
  try {
    const background = store?.getItem(BACKGROUND_KEY)
    const battery = store?.getItem(BATTERY_KEY)
    if (background === "1" || background === "0") found.liveBackground = background === "1"
    if (battery === "1" || battery === "0") found.liveOnBattery = battery === "1"
  } catch {
    // Storage blocked: nothing to move.
  }
  return found
}

export function clearLegacyLivePrefs(store: (Store & Pick<Storage, "removeItem">) | null = defaultStore()): void {
  try {
    store?.removeItem(BACKGROUND_KEY)
    store?.removeItem(BATTERY_KEY)
  } catch {
    // Storage blocked: it stays, and is tried again next time.
  }
}

// Moves an earlier per-browser choice into the settings, once. A locked setting keeps its value. If a save fails the
// old keys stay, so the next load tries again. Returns the ids it saved.
export async function migrateLegacyLivePrefs(
  view: SettingsView,
  save: (id: "liveBackground" | "liveOnBattery", value: boolean) => Promise<boolean>,
  store: (Store & Pick<Storage, "removeItem">) | null = defaultStore(),
): Promise<string[]> {
  const old = legacyLivePrefs(store)
  const saved: string[] = []
  let ok = true
  for (const id of ["liveBackground", "liveOnBattery"] as const) {
    const wanted = old[id]
    if (wanted === undefined) continue
    const current = view.settings.find((setting) => setting.id === id)
    if (!current || current.locked || current.value === wanted) continue
    if (await save(id, wanted)) saved.push(id)
    else ok = false
  }
  if (ok) clearLegacyLivePrefs(store)
  return saved
}

let syncing: Promise<void> | null = null

// Loads the settings once per page (the feed above then fills the choices) and moves old browser choices over.
export function syncLivePrefs(): Promise<void> {
  syncing ??= (async () => {
    const view = await fetchSettings()
    if (view === null) {
      syncing = null
      return
    }
    await migrateLegacyLivePrefs(view, async (id, value) => (await saveSetting(id, value)).ok)
  })()
  return syncing
}

export function readActivityMode(store: Store | null = defaultStore(), fallback: ActivityMode = "live"): ActivityMode {
  try {
    const saved = store?.getItem(MODE_KEY)
    return MODES.find((mode) => mode === saved) ?? fallback
  } catch {
    return fallback
  }
}

export function writeActivityMode(mode: ActivityMode, store: Store | null = defaultStore()): void {
  try {
    store?.setItem(MODE_KEY, mode)
  } catch {
    // Storage blocked: the choice lasts until reload.
  }
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange)
  return () => listeners.delete(onChange)
}

function useSynced(): void {
  useEffect(() => {
    void syncLivePrefs()
  }, [])
}

export function useLiveBackground(): boolean {
  useSynced()
  return useSyncExternalStore(subscribe, () => prefs.background, () => prefs.background)
}

export function useLiveOnBattery(): boolean {
  useSynced()
  return useSyncExternalStore(subscribe, () => prefs.onBattery, () => prefs.onBattery)
}
