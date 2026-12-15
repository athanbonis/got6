import os from "node:os"
import { claudeConfigDir } from "./claudeCommands.js"

// Where the Default login's Claude folder comes from. The server sets it at start to follow the default account (see
// cli/claudeFolderNow.ts); until then, and in tests, it is CLAUDE_CONFIG_DIR, else ~/.claude.
let source: () => string = () => claudeConfigDir(process.env, os.homedir())

export function setClaudeFolderSource(next: () => string): void {
  source = next
}

export function claudeFolder(): string {
  return source()
}
