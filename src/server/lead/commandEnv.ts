import { SAFE_GIT_ENV } from "../core/git.js"
import { shellEnv } from "../shell/shellCommand.js"

// The environment a run_command process gets: the owner's, without Got6's own variables or an agent's API keys, and set up so
// nothing waits for a person (no prompts, no pager, no editor).

// API provider keys Got6 and its agents use. A value equal to one of Got6's own secrets is dropped too (shellEnv).
const KEY_NAMES: ReadonlySet<string> = new Set(["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "OPENAI_API_KEY", "CODEX_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "XAI_API_KEY", "GROK_API_KEY", "KIMI_API_KEY", "MOONSHOT_API_KEY", "OPENROUTER_API_KEY", "AZURE_OPENAI_API_KEY", "AWS_BEARER_TOKEN_BEDROCK"])

export const QUIET_ENV: Readonly<Record<string, string>> = {
  ...SAFE_GIT_ENV,
  GH_PROMPT_DISABLED: "1",
  GH_NO_UPDATE_NOTIFIER: "1",
  GH_SPINNER_DISABLED: "1",
  GIT_PAGER: "cat",
  GH_PAGER: "cat",
  PAGER: "cat",
  GIT_EDITOR: "true",
  GIT_SEQUENCE_EDITOR: "true",
  // Empty: git opens no password window.
  GIT_ASKPASS: "",
  SSH_ASKPASS_REQUIRE: "never",
  NO_COLOR: "1",
}

export function commandEnv(parent: NodeJS.ProcessEnv, secrets: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(shellEnv(parent, secrets))) {
    const upper = name.toUpperCase()
    if (upper.startsWith("GOT6_") || KEY_NAMES.has(upper)) continue
    // Windows names are not case-sensitive: a lower-case twin of a quiet setting must not win.
    if (Object.hasOwn(QUIET_ENV, upper)) continue
    out[name] = value
  }
  return { ...out, ...QUIET_ENV }
}
