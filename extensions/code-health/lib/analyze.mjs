// Checks one checkout against its base: health per changed file, hotspots, new cycles, coverage. Read-only.
import { createHash } from "node:crypto"
import { changedLineCoverage, parseReport } from "./coverage.mjs"
import { newCycles } from "./cycles.mjs"
import { findReports, mtimeOf, readReport, readText } from "./files.mjs"
import { gitText, runGit } from "./git.mjs"
import { parseAddedLines, parseCatFile, parseChurn, parseNameStatus } from "./gitText.mjs"
import { buildGraph, CYCLE_LANGS, CYCLE_SKIPPED } from "./imports.mjs"
import { languageOf } from "./languages.mjs"
import { measureSource } from "./measure.mjs"
import { findHotspots } from "./risk.mjs"
import { scoreMeasures } from "./score.mjs"

export const MAX_CHANGED_FILES = 200
export const MAX_GRAPH_FILES = 4000

const scoreOf = (text, lang) => (text === null ? null : scoreMeasures(measureSource(text, lang)))

// Base side of each path, in one cat-file call.
async function baseTexts(git, root, rev, paths, timeoutMs) {
  if (paths.length === 0) return []
  const input = paths.map((file) => `${rev}:${file}\n`).join("")
  const result = await runGit(git, root, ["cat-file", "--batch"], { input, timeoutMs })
  return result.code === 0 && !result.tooBig && !result.timedOut ? parseCatFile(result.stdout, paths.length) : paths.map(() => null)
}

// The cheap part: what changed and a key for it. null when the merge base can't be found.
export async function changesOf(git, root, base, timeoutMs) {
  const head = (await gitText(git, root, ["rev-parse", "HEAD"], { timeoutMs }))?.trim() ?? ""
  const mergeBase = (await gitText(git, root, ["merge-base", base, "HEAD"], { timeoutMs }))?.trim() ?? ""
  if (head === "" || mergeBase === "") return null
  const status = (await gitText(git, root, ["diff", "--name-status", "-z", "-M", "--no-ext-diff", "--no-textconv", mergeBase], { timeoutMs })) ?? ""
  const untracked = ((await gitText(git, root, ["ls-files", "--others", "--exclude-standard", "-z"], { timeoutMs })) ?? "").split("\0").filter((file) => file !== "")
  const files = [...parseNameStatus(status), ...untracked.map((file) => ({ status: "A", path: file, untracked: true }))]
  return { head, mergeBase, files }
}

export async function stateKey(root, changes, extra) {
  const mtimes = await Promise.all(changes.files.map((file) => mtimeOf(root, file.path)))
  const reports = await findReports(root)
  const key = createHash("sha256").update(JSON.stringify({ head: changes.head, mergeBase: changes.mergeBase, files: changes.files, mtimes, reports, ...extra })).digest("hex")
  return { key, reports, newest: Math.max(0, ...mtimes) }
}

async function cyclesFor(git, root, files, baseByPath, headByPath, timeoutMs) {
  const langs = new Set(files.map((file) => file.lang).filter((lang) => lang !== null))
  const skipped = [...langs].filter((lang) => !CYCLE_LANGS.includes(lang)).map((lang) => CYCLE_SKIPPED[lang] ?? lang)
  const wanted = [...langs].filter((lang) => CYCLE_LANGS.includes(lang))
  const found = []
  const checked = []
  if (wanted.length === 0) return { found, checked, skipped }
  const tracked = await gitText(git, root, ["ls-files", "-z"], { timeoutMs })
  if (tracked === null) return { found, checked, skipped: [...skipped, ...wanted.map((lang) => `${lang} (git ls-files failed)`)] }
  const all = new Set([...tracked.split("\0").filter((file) => file !== ""), ...files.filter((file) => file.untracked).map((file) => file.path)])
  for (const lang of wanted) {
    const list = [...all].filter((file) => languageOf(file) === lang)
    if (list.length > MAX_GRAPH_FILES) {
      skipped.push(`${lang} (over ${MAX_GRAPH_FILES} files)`)
      continue
    }
    const head = new Map()
    for (const file of list) {
      const text = headByPath.get(file) ?? (await readText(root, file))
      if (text !== null) head.set(file, text)
    }
    const base = new Map(head)
    const changed = new Set()
    for (const file of files.filter((entry) => entry.lang === lang)) {
      base.delete(file.path)
      const old = file.old ?? file.path
      const before = baseByPath.get(old) ?? null
      if (before !== null) base.set(old, before)
      if (file.status === "D") head.delete(file.path)
      changed.add(file.path)
      changed.add(old)
    }
    const headGraph = buildGraph(lang, head)
    const baseGraph = buildGraph(lang, base)
    const nodes = new Set()
    for (const file of changed) for (const node of [...(headGraph.nodesOf.get(file) ?? []), ...(baseGraph.nodesOf.get(file) ?? [])]) nodes.add(node)
    found.push(...newCycles(headGraph.graph, baseGraph.graph, nodes))
    checked.push(lang)
  }
  return { found: found.slice(0, 3), checked, skipped }
}

async function coverageFor(root, reports, added, newest) {
  if (reports.length === 0) return { state: "none" }
  const parsed = []
  for (const report of reports) {
    const text = await readReport(root, report.rel)
    if (text !== null) parsed.push(parseReport(report.rel, text))
  }
  const result = changedLineCoverage(parsed, added)
  if (result.percent === null) return { state: "no-lines" }
  const stale = Math.max(...reports.map((report) => report.mtime)) < newest
  return { state: "measured", percent: result.percent, known: result.known, stale }
}

// Everything for one checkout. deadline: ms timestamp; past it, what is left is skipped and said so.
export async function analyze({ git, root, changes, reports, newest, months, deadline, now = Date.now }) {
  const left = () => Math.max(1000, Math.min(15_000, deadline - now()))
  const incomplete = []
  let files = changes.files.map((file) => ({ ...file, lang: languageOf(file.path) }))
  const unscored = files.filter((file) => file.lang === null).length
  files = files.filter((file) => file.lang !== null)
  if (files.length > MAX_CHANGED_FILES) {
    incomplete.push(`only ${MAX_CHANGED_FILES} of ${files.length} changed files scored`)
    files = files.slice(0, MAX_CHANGED_FILES)
  }

  const basePaths = files.filter((file) => file.status !== "A").map((file) => file.old ?? file.path)
  const baseList = await baseTexts(git, root, changes.mergeBase, basePaths, left())
  const baseByPath = new Map(basePaths.map((file, k) => [file, baseList[k]]))
  const headByPath = new Map()
  for (const file of files) if (file.status !== "D") headByPath.set(file.path, await readText(root, file.path))

  const scored = files.map((file) => {
    const before = file.status === "A" ? null : scoreOf(baseByPath.get(file.old ?? file.path) ?? null, file.lang)
    const after = file.status === "D" ? null : scoreOf(headByPath.get(file.path) ?? null, file.lang)
    return { path: file.path, status: file.status, lang: file.lang, base: before?.score ?? null, head: after?.score ?? null, headReasons: after?.reasons ?? [] }
  })
  const unread = scored.filter((file) => file.status !== "D" && file.head === null).length
  if (unread > 0) incomplete.push(`${unread} file${unread === 1 ? "" : "s"} too big or unreadable`)

  const diff = (await gitText(git, root, ["diff", "-U0", "--no-color", "--no-ext-diff", "--no-textconv", "-M", changes.mergeBase], { timeoutMs: left() })) ?? ""
  const added = parseAddedLines(diff)
  for (const file of changes.files.filter((entry) => entry.untracked)) {
    const text = headByPath.get(file.path) ?? (await readText(root, file.path))
    if (text !== null) added.set(file.path, text.split("\n").map((_line, k) => k + 1))
  }
  const changedLines = [...added.values()].reduce((sum, lines) => sum + lines.length, 0)

  let churn = new Map()
  if (now() < deadline) {
    const log = await gitText(git, root, ["log", `--since=${months} months ago`, "--no-merges", "--format=@@%H", "--name-only", "--max-count=5000", changes.mergeBase], { timeoutMs: left() })
    if (log === null) incomplete.push("churn not read")
    else churn = parseChurn(log)
  } else incomplete.push("ran out of time before churn")
  const hotspots = findHotspots(scored, churn)

  let cycles = { found: [], checked: [], skipped: [] }
  if (now() < deadline) cycles = await cyclesFor(git, root, files, baseByPath, headByPath, left())
  else incomplete.push("ran out of time before cycles")

  const coverage = await coverageFor(root, reports, added, newest)
  return { files: scored, unscored, hotspots, cycles, coverage, changedLines, incomplete }
}
