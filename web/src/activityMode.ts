// The Activity page's tab, List, Usage or Jobs (List by default, per browser). An old stored "live" falls back to List.

export type ActivityMode = "list" | "usage" | "jobs"
const MODES: readonly ActivityMode[] = ["list", "usage", "jobs"]
const MODE_KEY = "got6:activityMode"

type Store = Pick<Storage, "getItem" | "setItem">

function defaultStore(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function readActivityMode(store: Store | null = defaultStore()): ActivityMode {
  try {
    const saved = store?.getItem(MODE_KEY)
    return MODES.find((mode) => mode === saved) ?? "list"
  } catch {
    return "list"
  }
}

export function writeActivityMode(mode: ActivityMode, store: Store | null = defaultStore()): void {
  try {
    store?.setItem(MODE_KEY, mode)
  } catch {
    // Storage blocked: the choice lasts until reload.
  }
}
