import { adapterFor } from "../engine/adapters.js"
import { parseStoredSettings, readStoredSettingsText } from "../settings/settingsStore.js"
import { openAccountsStore } from "../usage/accountsStore.js"

// The environment of the kind's default account, read from Got6's data folder at each call (read-only), for a check of who
// is signed in: the usual login is the default account when one is set. Empty when none is set, the setting is off, or
// anything cannot be read.
export function defaultAccountEnvNow(dir: string, kind: string): Record<string, string> {
  try {
    const enabled = parseStoredSettings(readStoredSettingsText(dir)).multiAccounts === true
    const store = openAccountsStore({ dir, enabled: () => enabled })
    const folder = store.folderOf(kind, store.kind(kind).defaultId)
    return folder === null ? {} : (adapterFor(kind)?.headless?.accountEnv?.(folder) ?? {})
  } catch {
    return {}
  }
}
