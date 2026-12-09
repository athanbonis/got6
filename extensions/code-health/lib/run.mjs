// The panel command: every branch checked out in the owner's folders, checked against the base. Read-only on the repos.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { existsSync, realpathSync } from "node:fs"
import path from "node:path"
import { analyze, changesOf, stateKey } from "./analyze.mjs"
import { findGit, gitText } from "./git.mjs"
import { parseWorktrees } from "./gitText.mjs"
import { panelAnswer } from "./panel.mjs"
import { assessRisk } from "./risk.mjs"

export const MAX_BRANCHES = 12
// Got6 waits 90 s for the panel; we stop starting new work well before.
export const BUDGET_MS = 60_000
const FOLDER_SETTINGS = ["folder", "folder-2"]

// Months of history for churn: 1 to 36, 6 when empty or bad.
export function monthsOf(value) {
  const months = Number(String(value ?? "").trim())
  return Number.isInteger(months) && months >= 1 && months <= 36 ? months : 6
}

const BRANCH = /^[\w./-]{1,200}$/

// The base to compare with: the owner's (or origin/ of it), else origin's default, else main or master.
export async function resolveBase(git, root, wanted) {
  const verify = async (ref) => (BRANCH.test(ref) && !ref.startsWith("-") && (await gitText(git, root, ["rev-parse", "--verify", "-q", `${ref}^{commit}`])) !== null ? ref : null)
  const name = String(wanted ?? "").trim()
  if (name !== "") return (await verify(name)) ?? (await verify(`origin/${name}`))
  const head = (await gitText(git, root, ["symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"]))?.trim() ?? ""
  if (head !== "" && (await verify(head)) !== null) return head
  return (await verify("main")) ?? (await verify("master"))
}

// Real paths, so links and Windows short names compare equal.
const samePath = (a, b) => {
  const norm = (value) => {
    try {
      return realpathSync.native(value).replace(/[\\/]+$/, "")
    } catch {
      return path.resolve(value).replace(/[\\/]+$/, "")
    }
  }
  return process.platform === "win32" ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b)
}

async function loadCache(dataDir) {
  if (!dataDir) return {}
  try {
    const parsed = JSON.parse(await readFile(path.join(dataDir, "cache.json"), "utf8"))
    return parsed !== null && typeof parsed === "object" ? parsed : {}
  } catch {
    return {}
  }
}

async function saveCache(dataDir, cache) {
  if (!dataDir) return
  try {
    await mkdir(dataDir, { recursive: true })
    const file = path.join(dataDir, "cache.json")
    await writeFile(`${file}.tmp`, JSON.stringify(cache))
    await rename(`${file}.tmp`, file)
  } catch {
    // A cache we can't write only costs time.
  }
}

export async function runPanel({ settings = {}, env = process.env, dataDir = env.GOT6_EXTENSION_DATA, now = Date.now } = {}) {
  const folders = FOLDER_SETTINGS.map((id) => String(settings[id] ?? "").trim()).filter((folder) => folder !== "")
  if (folders.length === 0) return { error: "setup", message: "Pick a git folder in this extension's settings." }
  const git = findGit(env)
  if (git === null) return { error: "setup", message: "git is not on PATH." }
  const months = monthsOf(settings.months)
  const deadline = now() + BUDGET_MS
  const cache = await loadCache(dataDir)
  const nextCache = {}
  const results = []
  let quiet = 0
  let left = 0
  for (const folder of folders) {
    const repo = path.basename(folder)
    if (!path.isAbsolute(folder) || !existsSync(folder)) {
      results.push({ repo, branch: folder, error: "Folder not found." })
      continue
    }
    const top = (await gitText(git, folder, ["rev-parse", "--show-toplevel"]))?.trim() ?? ""
    if (top === "" || !samePath(top, folder)) {
      results.push({ repo, branch: folder, error: "Not the top folder of a git checkout." })
      continue
    }
    const base = await resolveBase(git, folder, settings.base)
    if (base === null) {
      results.push({ repo, branch: folder, error: `Base branch "${String(settings.base ?? "").trim() || "main"}" not found.` })
      continue
    }
    const baseName = base.replace(/^origin\//, "")
    const worktrees = parseWorktrees((await gitText(git, folder, ["worktree", "list", "--porcelain"])) ?? "").filter((tree) => tree.branch !== baseName && existsSync(tree.path))
    for (const tree of worktrees) {
      if (results.length >= MAX_BRANCHES || now() > deadline) {
        left++
        continue
      }
      const timeoutMs = Math.max(1000, Math.min(15_000, deadline - now()))
      const changes = await changesOf(git, tree.path, base, timeoutMs)
      if (changes === null) {
        results.push({ repo, branch: tree.branch, error: `No common history with ${base}.` })
        continue
      }
      if (changes.files.length === 0) {
        quiet++
        continue
      }
      const state = await stateKey(tree.path, changes, { base, months, day: new Date(now()).toISOString().slice(0, 10) })
      const cached = cache[tree.path]
      const analysis = cached?.key === state.key ? cached.analysis : await analyze({ git, root: tree.path, changes, reports: state.reports, newest: state.newest, months, deadline, now })
      if (analysis.incomplete.length === 0) nextCache[tree.path] = { key: state.key, analysis }
      results.push({ repo, branch: tree.branch, base, analysis, risk: assessRisk(analysis) })
    }
  }
  await saveCache(dataDir, nextCache)
  return panelAnswer(results, { left, quiet })
}
