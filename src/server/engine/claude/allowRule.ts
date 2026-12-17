// "Don't ask again": the Claude Code allow rule a Bash call may be saved as, or null when it may only be allowed once.
// Only simple commands Got6 surely recognises (tests, builds, type checks), never a risky word, never bare Bash or Bash(*).
// Rule syntax: https://code.claude.com/docs/en/permissions (Bash(prefix:*) matches the prefix; && and the like are not covered).

// The first words, as typed. "run" takes one script name after it.
const SAFE_PREFIXES: readonly (readonly string[])[] = [
  ["npm", "test"],
  ["npm", "run"],
  ["pnpm", "test"],
  ["pnpm", "run"],
  ["yarn", "test"],
  ["yarn", "run"],
  ["npx", "vitest"],
  ["npx", "tsc"],
  ["npx", "eslint"],
  ["pnpm", "exec", "vitest"],
  ["pnpm", "exec", "tsc"],
  ["go", "test"],
  ["go", "build"],
  ["go", "vet"],
  ["cargo", "test"],
  ["cargo", "build"],
  ["cargo", "check"],
  ["cargo", "clippy"],
  ["pytest"],
  ["python", "-m", "pytest"],
  ["python3", "-m", "pytest"],
  ["git", "status"],
]

// Shell syntax, quotes, globs, variables, redirects and line breaks: anything past one plain command.
const SHELL_SYNTAX = /[;&|<>`$(){}[\]*?!~\\'"#\n\r\t]/
// Risky words stand alone or between - _ . / : (test_push, deploy:prod); secret-like words count anywhere.
const RISKY = /(^|[^a-z0-9])(push|rm|rmdir|delete|del|unlink|remove|merge|release|publish|deploy|force|reset|clean|prune|sudo|su|chmod|chown|kill|keys?|login|auth)(?![a-z0-9])|secret|token|passw|credential|ssh|gpg|\.env|--hard|(^|\s)-[a-z]*f(\s|$)/i
const SCRIPT = /^[a-z0-9][a-z0-9:._-]{0,40}$/i
const MAX_COMMAND = 300

export function claudeAllowRule(toolName: string, command: unknown): string | null {
  if (toolName !== "Bash" || typeof command !== "string") return null
  const trimmed = command.trim()
  if (trimmed === "" || trimmed.length > MAX_COMMAND || SHELL_SYNTAX.test(trimmed) || RISKY.test(trimmed)) return null
  const words = trimmed.split(/\s+/)
  const prefix = SAFE_PREFIXES.find((safe) => safe.every((word, index) => words[index] === word))
  if (prefix === undefined) return null
  const run = prefix[prefix.length - 1] === "run"
  const script = run ? words[prefix.length] : undefined
  if (run && (script === undefined || !SCRIPT.test(script))) return null
  const kept = script === undefined ? prefix : [...prefix, script]
  return `Bash(${kept.join(" ")}:*)`
}

// A saved rule is used only when it is exactly what claudeAllowRule would make: a hand-edited file adds nothing broader.
export function isClaudeAllowRule(rule: string): boolean {
  const match = /^Bash\(([^()]+):\*\)$/.exec(rule)
  return match !== null && claudeAllowRule("Bash", match[1]) === rule
}

export function claudeAllowRuleArgs(rules: readonly string[]): string[] {
  const kept = [...new Set(rules.filter(isClaudeAllowRule))]
  return kept.length === 0 ? [] : ["--allowedTools", kept.join(",")]
}
