import { writeFileSync } from "node:fs"
import path from "node:path"

// An install from before the list: the three fixed entries in providers.json, all off. Written once (an existing file stays),
// and the folder is returned, so a test can open a store with it: openProvidersStore({ dir: oldProviders(dir) }).
export const OLD_FILE = { providers: { openrouter: { enabled: false, keyEnv: "OR_KEY" }, bedrock: { enabled: false, region: "us-east-1" }, custom: { enabled: false, keyEnv: "GW_KEY", baseUrl: "https://gw.example.com" } }, spaces: [], agents: [] }

export function oldProviders(dir: string, file: object = OLD_FILE): string {
  try {
    writeFileSync(path.join(dir, "providers.json"), JSON.stringify(file), { flag: "wx" })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
  }
  return dir
}
