export type AgentNameCheck = { ok: true; name: string } | { ok: false; error: "bad_name" | "name_taken" }

// Starts with a letter or digit: never an option ("-x") or a dot name like "..".
const AGENT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/

// The name also becomes a git branch component when the agent gets its own worktree.
export function isBranchSafeName(name: string): boolean {
  return !name.includes("..") && !name.endsWith(".") && !/\.lock$/i.test(name)
}

export function checkAgentName(raw: string, liveNames: readonly string[]): AgentNameCheck {
  const name = raw.trim()
  if (!AGENT_NAME.test(name)) return { ok: false, error: "bad_name" }
  const lower = name.toLowerCase()
  if (liveNames.some((taken) => taken.toLowerCase() === lower)) return { ok: false, error: "name_taken" }
  return { ok: true, name }
}
