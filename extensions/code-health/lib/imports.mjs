// Import graphs: file to file for TS/JS and Python, namespace to namespace for C#. Only what resolves inside the repo.
import path from "node:path"
import { stripSource } from "./strip.mjs"

// Languages whose cycles we check, and what we say for the others.
export const CYCLE_LANGS = ["js", "py", "cs"]
export const CYCLE_SKIPPED = { go: "Go (its compiler refuses cycles)", java: "Java" }

const JS_EXTS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]
const JS_SWAP = { ".js": [".ts", ".tsx"], ".jsx": [".tsx"], ".mjs": [".mts"], ".cjs": [".cts"] }

// Runtime imports only: "import type" and "export type" are left out, and so are dynamic import() calls.
export function jsSpecifiers(text) {
  const code = stripSource(text, "js", { keepStrings: true })
  const found = []
  const fromRe = /\b(import|export)\s+(type\s+)?([^'";]*?)\bfrom\s*(['"])([^'"\n]+)\4/g
  for (const match of code.matchAll(fromRe)) if (match[2] === undefined) found.push(match[5])
  for (const match of code.matchAll(/\bimport\s*(['"])([^'"\n]+)\1/g)) found.push(match[2])
  for (const match of code.matchAll(/\brequire\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g)) found.push(match[2])
  return found
}

export function resolveJs(from, spec, files) {
  if (!spec.startsWith(".")) return null
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec))
  const ext = path.posix.extname(base)
  const candidates = [base]
  for (const swap of JS_SWAP[ext] ?? []) candidates.push(base.slice(0, -ext.length) + swap)
  for (const add of JS_EXTS) candidates.push(base + add, `${base}/index${add}`)
  return candidates.find((candidate) => files.has(candidate)) ?? null
}

// Column-0 imports only: indented ones (inside a function or an if TYPE_CHECKING) do not run at load.
export function pyImports(text) {
  const code = stripSource(text, "py")
  const found = []
  for (const match of code.matchAll(/^from\s+(\.*)([\w.]*)\s+import\s+(\([^)]*\)|[^\n]*)/gm)) {
    const names = match[3].replace(/[()]/g, "").split(",").map((name) => name.trim().split(/\s+as\s+/)[0].trim()).filter((name) => /^\w+$/.test(name))
    found.push({ level: match[1].length, module: match[2], names })
  }
  for (const match of code.matchAll(/^import\s+([^\n]+)/gm)) {
    for (const part of match[1].split(",")) {
      const module = part.trim().split(/\s+as\s+/)[0].trim()
      if (/^[\w.]+$/.test(module)) found.push({ level: 0, module, names: [] })
    }
  }
  return found
}

const pyModule = (dir, dotted, files) => {
  const stem = path.posix.join(dir, ...dotted.split(".").filter((part) => part !== ""))
  return [`${stem}.py`, `${stem}/__init__.py`].find((candidate) => files.has(candidate)) ?? null
}

export function resolvePy(from, entry, files) {
  const targets = []
  const roots = entry.level > 0 ? [path.posix.join(path.posix.dirname(from), ...Array(entry.level - 1).fill(".."))] : ["", "src"]
  for (const root of roots) {
    const module = entry.module === "" ? null : pyModule(root, entry.module, files)
    if (module !== null) targets.push(module)
    // from pkg import sub: sub may be a module of its own.
    for (const name of entry.names) {
      const sub = pyModule(root, entry.module === "" ? name : `${entry.module}.${name}`, files)
      if (sub !== null) targets.push(sub)
    }
    if (targets.length > 0) break
  }
  return targets.map((target) => path.posix.normalize(target))
}

export function csNamespaces(text) {
  const code = stripSource(text, "cs")
  return [...code.matchAll(/\bnamespace\s+([\w.]+)/g)].map((match) => match[1])
}

export function csUsings(text) {
  const code = stripSource(text, "cs")
  return [...code.matchAll(/^\s*(?:global\s+)?using\s+(?!static\b)(?:\w+\s*=\s*)?([\w.]+)\s*;/gm)].map((match) => match[1])
}

// The longest declared namespace that is the name or a prefix of it.
function declaredPrefix(name, declared) {
  let current = name
  while (current !== "") {
    if (declared.has(current)) return current
    const dot = current.lastIndexOf(".")
    current = dot < 0 ? "" : current.slice(0, dot)
  }
  return null
}

const addEdge = (graph, from, to) => {
  if (from === to) return
  if (!graph.has(from)) graph.set(from, new Set())
  graph.get(from).add(to)
}

// files: Map of repo path to text, all in one language. Returns Map of node to Set of nodes, and each file's own nodes.
export function buildGraph(lang, files) {
  const graph = new Map()
  const nodesOf = new Map()
  const names = new Set(files.keys())
  if (lang === "cs") {
    const spaces = new Map([...files].map(([file, text]) => [file, csNamespaces(text)]))
    const declared = new Set([...spaces.values()].flat())
    for (const [file, text] of files) {
      const own = spaces.get(file)
      nodesOf.set(file, own)
      for (const used of csUsings(text)) {
        const target = declaredPrefix(used, declared)
        if (target !== null) for (const from of own) addEdge(graph, from, target)
      }
    }
    return { graph, nodesOf }
  }
  for (const [file, text] of files) {
    nodesOf.set(file, [file])
    if (lang === "js") for (const spec of jsSpecifiers(text)) {
      const target = resolveJs(file, spec, names)
      if (target !== null) addEdge(graph, file, target)
    }
    if (lang === "py") for (const entry of pyImports(text)) for (const target of resolvePy(file, entry, names)) addEdge(graph, file, target)
  }
  return { graph, nodesOf }
}
