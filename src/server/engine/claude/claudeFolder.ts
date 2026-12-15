import { claudeConfigDir } from "./claudeCommands.js"

// The Claude folder Got6's settings checks use: the default account's folder. With multiple accounts on and an added
// account as the Claude default, that account's folder; else CLAUDE_CONFIG_DIR, else ~/.claude.
export function resolveClaudeFolder(deps: { defaultAccountFolder: string | null; env: Readonly<Record<string, string | undefined>>; home: string }): string {
  return deps.defaultAccountFolder !== null && deps.defaultAccountFolder !== "" ? deps.defaultAccountFolder : claudeConfigDir(deps.env, deps.home)
}
