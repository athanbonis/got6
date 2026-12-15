import os from "node:os"
import { resolveClaudeFolder } from "../engine/claude/claudeFolder.js"
import { parseStoredSettings, readStoredSettingsText } from "../settings/settingsStore.js"
import { openAccountsStore } from "../usage/accountsStore.js"

// The Claude folder for a settings check, read from Got6's data folder at each call (read-only), so it works without
// the server and sees a default changed while Got6 runs. Any trouble reading falls back to the usual folder.
export function claudeFolderNow(dir: string, env: Readonly<Record<string, string | undefined>> = process.env, home: string = os.homedir()): string {
  let defaultAccountFolder: string | null = null
  try {
    const enabled = parseStoredSettings(readStoredSettingsText(dir)).multiAccounts === true
    const store = openAccountsStore({ dir, enabled: () => enabled })
    defaultAccountFolder = store.folderOf("claude", store.kind("claude").defaultId)
  } catch {
    defaultAccountFolder = null
  }
  return resolveClaudeFolder({ defaultAccountFolder, env, home })
}
