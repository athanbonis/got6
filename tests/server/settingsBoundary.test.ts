import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { expect, test } from "vitest"

// Invariant 11: only the code named in CLAUDE.md touches the Claude Code settings file.
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../src")

// installHook.ts defines claudeSettingsPath (setup, uninstall, status, start note, Setup page clean-up);
// claudeSettingsRead.ts is the Settings page's read-only check; main.ts passes the path to them.
const ALLOWED = ["server/engine/claude/installHook.ts", "server/engine/claude/claudeSettingsRead.ts", "server/main.ts"]
// Got6's own settings.json, in its data folder: not Claude Code's.
const OWN_SETTINGS = "server/settings/settingsStore.ts"
// The Lead desk folder's own project settings (<desk>/.claude/settings.json), not the user's Claude Code settings.
const DESK_SETTINGS = "server/engine/claude/claudeLeadFolder.ts"
// The data-version file list names Got6's own settings.json.
const DATA_FILES = "server/core/data/stateFiles.ts"

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(full)
    return /\.(ts|tsx|mts|js|mjs|cjs)$/.test(entry.name) ? [full] : []
  })
}

// Comments may name the file; only code counts.
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1")
}

const files = sourceFiles(SRC).map((file) => ({ name: path.relative(SRC, file).split(path.sep).join("/"), text: code(readFileSync(file, "utf8")) }))

test("only the allowed modules name the Claude Code settings path", () => {
  expect(files.length).toBeGreaterThan(50)
  const naming = files.filter((file) => /claudeSettingsPath|settings(\.local)?\.json/.test(file.text)).map((file) => file.name)
  expect(naming.filter((name) => !ALLOWED.includes(name) && name !== OWN_SETTINGS && name !== DESK_SETTINGS && name !== DATA_FILES)).toEqual([])
  // The allowed ones are really there, so a rename cannot make this pass empty.
  for (const name of ALLOWED) expect(naming).toContain(name)
  const own = files.find((file) => file.name === OWN_SETTINGS)
  expect(own?.text).not.toMatch(/\.claude|homedir/)
})

test("claudeSettingsRead.ts imports no file-writing function", () => {
  const reader = files.find((file) => file.name === "server/engine/claude/claudeSettingsRead.ts")?.text ?? ""
  expect(reader).not.toBe("")
  const imports = [...reader.matchAll(/import\s+([\s\S]*?)\s+from\s+["']([^"']+)["']/g)].map((match) => ({ names: match[1], from: match[2] }))
  for (const entry of imports) {
    expect(entry.names).not.toMatch(/write|append|rename|unlink|rm\b|rmSync|mkdir|copy|cp\b|truncate|chmod|symlink|open\b|createWriteStream/i)
    // No namespace or default import of fs that could reach a writer.
    if (/^(node:)?fs(\/promises)?$/.test(entry.from)) expect(entry.names.trim().startsWith("{")).toBe(true)
  }
  expect(reader).not.toMatch(/\b(writeFile|writeFileSync|appendFile|rename|renameSync|unlink|rmSync|createWriteStream)\s*\(/)
})
