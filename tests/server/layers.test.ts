import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { expect, test } from "vitest"

// Checks the layer rules in docs/architecture.md ("Folders and layers") on every import in src/server/,
// type-only imports included. Keep this table and the doc in step.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const serverDir = path.join(root, "src/server")
const hookDir = path.join(root, "src/hook")

const LAYERS: Record<string, number> = {
  kit: -1, // the artifact kit files and paths; core/ (publicFiles) and phone/ need its paths
  core: 0,
  processes: 1,
  messages: 1,
  shell: 2,
  engine: 3,
  settings: 4,
  usage: 4,
  permissions: 4,
  prs: 4,
  previews: 4,
  extensions: 4,
  updates: 4,
  restart: 4, // what a stop cut off: the outbox and the busy agents
  service: 4,
  install: 5,
  phone: 4,
  presets: 4, // presets.json and its routes, on engine/ (adapters' built-in picks, the place switch)
  handover: 5,
  connectors: 5, // app-owned connectors (connectors/jira); MCP tools built on engine/ and permissions/
  spaces: 6,
  worktrees: 7,
  repos: 8,
  gates: 9,
  agentTools: 9,
  lead: 10,
  http: 12,
  cli: 13,
  "": 14, // main.ts, demo.ts
}
const ROUTES_LAYER = 11
const PRODUCTS = new Set(["claude", "codex", "antigravity", "kimi", "grok"])
// Outside engine/, only these import a product file directly (plus route files).
const PRODUCT_IMPORTERS = new Set(["cli", "http", "settings", ""])

// Imports that break a rule on purpose. "from -> to", paths from src/server/, with the reason. Keep it short.
const REPO_STORE = "folder agents make worktrees in a space's attached repos; the repo store stays with repos/ and imports nothing above worktrees/"
const ALLOWED: Record<string, string> = {
  "worktrees/folderGuard.ts -> repos/repoRecords.ts": REPO_STORE,
  "worktrees/folderWorktrees.ts -> repos/repoRecords.ts": REPO_STORE,
}

type Place = { folder: string; layer: number; product?: string; routes: boolean }

function place(rel: string): Place {
  const parts = rel.split("/")
  const folder = parts.length > 1 ? parts[0]! : ""
  const product = folder === "engine" && parts.length > 2 && PRODUCTS.has(parts[1]!) ? parts[1] : undefined
  const base = parts[parts.length - 1]!
  const routes = base.endsWith("Routes.ts")
  const layer = rel === "http/stateRoutes.ts" ? 12 : routes ? ROUTES_LAYER : LAYERS[folder]
  if (layer === undefined) throw new Error(`src/server/${rel}: folder "${folder}" has no layer; add it to the table in docs/architecture.md and here`)
  return { folder, layer, product, routes }
}

function listFiles(dir: string, ext: RegExp): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((f) => f.split(path.sep).join("/"))
    .filter((f) => ext.test(f))
}

const SPEC = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)["']([^"']+)["']/gm

function specifiers(source: string): string[] {
  return [...source.matchAll(SPEC)].map((m) => m[1]!)
}

// Resolves a relative import to a path from src/server/, or undefined if it points elsewhere.
function target(fromRel: string, spec: string): string | undefined {
  if (!spec.startsWith(".")) return undefined
  const abs = path.resolve(path.dirname(path.join(serverDir, fromRel)), spec)
  const rel = path.relative(serverDir, abs).split(path.sep).join("/")
  if (rel.startsWith("..")) return undefined
  return rel.replace(/\.js$/, ".ts")
}

function broken(fromRel: string, toRel: string): string | undefined {
  const from = place(fromRel)
  const to = place(toRel)
  if (from.product || to.product || (from.folder === "engine" && to.folder === "engine")) {
    if (from.product && to.product && from.product !== to.product) return "a product folder never imports another product"
    if (!from.product && from.folder === "engine" && to.product && fromRel !== "engine/adapters.ts")
      return "in engine/, only adapters.ts imports a product file"
    if (from.folder !== "engine" && to.product && !from.routes && !PRODUCT_IMPORTERS.has(from.folder))
      return "outside engine/, only cli/, http/, settings/, route files and the root import a product file; go through engine/adapters.ts"
  }
  if (from.folder === to.folder && from.routes === to.routes) return undefined
  if (to.layer > from.layer) return `layer ${from.layer} may not import layer ${to.layer}`
  if (to.layer === from.layer && from.folder !== to.folder && !(from.routes && to.routes))
    return `folders in the same layer (${from.layer}) may not import each other`
  return undefined
}

test("src/server imports follow the layer rules", () => {
  const problems: string[] = []
  const used = new Set<string>()
  const files = listFiles(serverDir, /\.ts$/)
  expect(files.length).toBeGreaterThan(100)
  for (const rel of files) {
    const source = readFileSync(path.join(serverDir, rel), "utf8")
    for (const spec of specifiers(source)) {
      const to = target(rel, spec)
      if (!to) continue
      const rule = broken(rel, to)
      if (!rule) continue
      const key = `${rel} -> ${to}`
      if (ALLOWED[key] !== undefined) {
        used.add(key)
        continue
      }
      problems.push(`src/server/${rel} imports "${spec}" (src/server/${to}): ${rule}`)
    }
  }
  for (const key of Object.keys(ALLOWED)) if (!used.has(key)) problems.push(`allowed exception no longer needed, remove it: ${key}`)
  expect(problems, `Layer rules (docs/architecture.md, "Folders and layers"):\n${problems.join("\n")}`).toEqual([])
})

test("src/hook imports nothing from src/server", () => {
  const problems: string[] = []
  for (const rel of listFiles(hookDir, /\.m?js$/)) {
    for (const spec of specifiers(readFileSync(path.join(hookDir, rel), "utf8"))) {
      if (spec.includes("server/")) problems.push(`src/hook/${rel} imports "${spec}": src/hook/ imports nothing from src/server/`)
    }
  }
  expect(problems).toEqual([])
})

test("the checker catches a breaking import", () => {
  expect(broken("core/git.ts", "lead/leadDesk.ts")).toMatch(/layer 0 may not import layer 10/)
  expect(broken("usage/usage.ts", "settings/settingsStore.ts")).toMatch(/same layer/)
  expect(broken("lead/leadDesk.ts", "spaces/manageRoutes.ts")).toMatch(/layer 10 may not import layer 11/)
  expect(broken("engine/codex/codexAppServer.ts", "engine/claude/claudeHeadless.ts")).toMatch(/another product/)
  expect(broken("engine/headless.ts", "engine/claude/claudeHeadless.ts")).toMatch(/only adapters/)
  expect(broken("lead/leadDesk.ts", "engine/claude/claudeHeadless.ts")).toMatch(/adapters/)
  expect(broken("engine/adapters.ts", "engine/claude/claudeHeadless.ts")).toBeUndefined()
  expect(broken("settings/providersStore.ts", "engine/claude/claudeProviders.ts")).toBeUndefined()
  expect(broken("http/app.ts", "spaces/manageRoutes.ts")).toBeUndefined()
  expect(broken("spaces/manageRoutes.ts", "lead/leadDesk.ts")).toBeUndefined()
  expect(broken("http/stateRoutes.ts", "http/app.ts")).toBeUndefined()
  expect(specifiers('import type {\n  A,\n} from "./a.js"\nimport "./b.js"\nconst c = await import("./c.js")')).toEqual(["./a.js", "./b.js", "./c.js"])
})
