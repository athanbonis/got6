import { readdir } from "node:fs/promises"
import path from "node:path"
import type { Found, GateSlot } from "../../shared/qualityGate.js"
import { isRemotePath, readBoundedFile } from "../core/folders.js"
import type { SkillFinder } from "./gateSources.js"

// Quality gate: the repo's own checks beyond CI names: its skills, git hooks and the tools its workflow steps run. Read
// as text only; nothing here is ever run. Agent-neutral.

const SKILL_WORDS: readonly { slot: GateSlot; pattern: RegExp }[] = [
  { slot: "security", pattern: /secur|vulnerab|owasp|secret|\bcve\b|threat/i },
  { slot: "tests", pattern: /\btests?\b|testing|\bqa\b/i },
  { slot: "health", pattern: /code[ _-]?(health|quality)|maintainab|complexity|\blint/i },
  { slot: "review", pattern: /\breview|merge[ _-]?ready|pre[ _-]?pr/i },
  { slot: "fresh", pattern: /\bticket|acceptance|requirements?\b/i },
]

// The one slot a skill most likely fills, by its name and description; the first match in the list's order.
export function skillSlots(name: string, description: string): GateSlot[] {
  const text = `${name} ${description}`
  const hit = SKILL_WORDS.find((entry) => entry.pattern.test(text))
  return hit === undefined ? [] : [hit.slot]
}

const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/
const META = /^---\r?\n([\s\S]*?)\r?\n---/
const field = (block: string, key: string): string => {
  const raw = new RegExp(`^${key}:\\s*(.*)$`, "m").exec(block)?.[1] ?? ""
  return raw.trim().replace(/^["']|["']$/g, "").slice(0, 300)
}

export function parseSkillMeta(text: string): { name: string; description: string } | null {
  const block = META.exec(text)?.[1]
  if (block === undefined) return null
  const name = field(block, "name")
  // The name becomes a /command sent to the agent: plain command names only.
  return SKILL_NAME.test(name) ? { name, description: field(block, "description") } : null
}

export async function repoSkillFound(entries: readonly { dir: string; text: string }[], find: SkillFinder): Promise<Found[]> {
  const found: Found[] = []
  for (const entry of entries) {
    const meta = parseSkillMeta(entry.text)
    if (meta === null) continue
    const slots = skillSlots(meta.name, meta.description)
    if (slots.length === 0) continue
    const command = (await find(meta.name).catch(() => null)) ?? `/${meta.name}`
    for (const slot of slots) found.push({ slot, source: { kind: "skill", name: meta.name, command } })
  }
  return found
}

const TESTS = /\b(vitest|jest|pytest|rspec|mocha|phpunit|go test|cargo test|dotnet test|mvn test|(?:npm|pnpm|yarn|bun)(?: run)? test)\b/i
const SECURITY = /\b(codeql|osv-scanner|trufflehog|gitleaks|semgrep|snyk|detect-secrets|bandit|trivy|npm audit|pnpm audit|yarn audit|pip-audit|cargo audit|govulncheck|dependency-review)\b/i
const HEALTH = /\b(eslint|ruff|pylint|flake8|golangci-lint|rubocop|biome|sonar\w*|codescene|(?:npm|pnpm|yarn|bun)(?: run)? lint)\b/i

// Slots the tools named in a workflow's steps or a hook's commands fill. A reference to a secret is not a scan.
export function stepSlots(text: string): GateSlot[] {
  const clean = text
    .split(/\r?\n/)
    .filter((line) => !/^\s*#/.test(line))
    .join("\n")
    .replace(/\$\{\{[^}]*\}\}/g, "")
  const slots: GateSlot[] = []
  if (TESTS.test(clean)) slots.push("tests")
  if (SECURITY.test(clean)) slots.push("security")
  if (HEALTH.test(clean)) slots.push("health")
  return slots
}

export function hookFound(hooks: readonly { name: string; text: string }[]): Found[] {
  return hooks.flatMap((hook) => stepSlots(hook.text).map((slot): Found => ({ slot, source: { kind: "hook", name: hook.name } })))
}

export interface RepoChecks {
  skills: { dir: string; text: string }[]
  hooks: { name: string; text: string }[]
}

const MAX_BYTES = 32 * 1024
const MAX_ENTRIES = 40

const list = async (dir: string): Promise<string[]> => (await readdir(dir).catch(() => [])).slice(0, MAX_ENTRIES)

// .claude/skills/*/SKILL.md and the repo's git hooks (husky, .git/hooks without samples, lefthook, pre-commit) of a local checkout.
export async function readRepoChecks(folder: string): Promise<RepoChecks> {
  const none: RepoChecks = { skills: [], hooks: [] }
  if (folder === "" || !path.isAbsolute(folder) || isRemotePath(folder)) return none
  const skills: RepoChecks["skills"] = []
  for (const dir of await list(path.join(folder, ".claude", "skills"))) {
    const text = await readBoundedFile(path.join(folder, ".claude", "skills", dir, "SKILL.md"), MAX_BYTES)
    if (text !== null) skills.push({ dir, text })
  }
  const hooks: RepoChecks["hooks"] = []
  const add = async (name: string, file: string): Promise<void> => {
    const text = await readBoundedFile(file, MAX_BYTES)
    if (text !== null) hooks.push({ name, text })
  }
  for (const file of await list(path.join(folder, ".husky"))) {
    if (!file.startsWith("_") && !file.includes(".")) await add(`husky ${file}`, path.join(folder, ".husky", file))
  }
  for (const file of await list(path.join(folder, ".git", "hooks"))) {
    if (!file.endsWith(".sample") && !file.includes(".")) await add(`git ${file}`, path.join(folder, ".git", "hooks", file))
  }
  for (const file of ["lefthook.yml", "lefthook.yaml"]) await add("lefthook", path.join(folder, file))
  await add("pre-commit", path.join(folder, ".pre-commit-config.yaml"))
  return { skills, hooks }
}
