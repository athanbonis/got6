import { stat } from "node:fs/promises"
import path from "node:path"
import type { CheckId, SetupCheck } from "../../shared/firstRun.js"
import type { GhResult, GhRunner } from "../core/gh.js"
import { claudeInstallCommand } from "../engine/claude/claudeLaunch.js"

// Read-only checks for the first-run setup. Nothing here runs claude.

function envValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const key = Object.keys(env).find((candidate) => candidate.toUpperCase() === name)
  return key === undefined ? undefined : env[key]
}

export async function isFile(file: string): Promise<boolean> {
  const info = await stat(file).catch(() => null)
  return info !== null && info.isFile()
}

// The first file on PATH that would run as `name`, or null. Only looks at files; runs nothing.
export async function findOnPath(name: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform, exists: (file: string) => Promise<boolean> = isFile): Promise<string | null> {
  const win = platform === "win32"
  const join = win ? path.win32.join : path.posix.join
  const dirs = (envValue(env, "PATH") ?? "").split(win ? ";" : ":").filter((dir) => dir.trim() !== "")
  const exts = win ? (envValue(env, "PATHEXT") ?? ".COM;.EXE;.BAT;.CMD").split(";").filter((ext) => ext !== "") : [""]
  for (const dir of dirs) {
    for (const ext of exts) {
      const file = join(dir, name + ext)
      if (await exists(file)) return file
    }
  }
  return null
}

export interface CheckFacts {
  claudeFound: boolean
  ghFound: boolean
  // null: gh did not answer in time, so sign-in is not known.
  ghSignedIn: boolean | null
  gitFound: boolean
}

// "refused": only a Windows .cmd or .bat was found, and Got6 cannot start it without a shell.
export type Runnable = "found" | "missing" | "refused"

export interface CheckDeps {
  find: (name: string) => Promise<string | null>
  // Whether Got6 itself can start the program the way it runs agents (no shell). Without it, only find is used.
  runnable?: (name: string) => Runnable
  gh: GhRunner
  // Whether claude is signed in; null when unknown. Without it only PATH is checked.
  claudeSignedIn?: () => Promise<boolean | null>
  // The optional agy row (Antigravity, beta), from its own adapter; without it, agy is not checked.
  agy?: () => Promise<Omit<SetupCheck, "id">>
  // The same for codex (beta); only whether its login file exists.
  codexSignedIn?: () => Promise<boolean | null>
  // Whether the file found on PATH is a shim (mise) whose tool is not installed; never runs the shim.
  shimNotInstalled?: (name: string, file: string) => Promise<boolean>
  // Override for tests; the default keeps a stuck gh from holding up setup.
  ghTimeoutMs?: number
}

// gh auth status asks GitHub over the network.
export const GH_CHECK_TIMEOUT_MS = 6000

// The work's answer, or fallback once ms pass. The work itself is not stopped; its own timeout ends it.
export function withTimeout<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

async function ghFacts(deps: CheckDeps): Promise<Pick<CheckFacts, "ghFound" | "ghSignedIn">> {
  if ((await deps.find("gh")) === null) return { ghFound: false, ghSignedIn: false }
  // `gh auth status` only reads gh's own sign-in state.
  const auth = await withTimeout<GhResult | null | "late">(
    deps.gh(["auth", "status"]).catch(() => null),
    deps.ghTimeoutMs ?? GH_CHECK_TIMEOUT_MS,
    "late",
  )
  if (auth === "late") return { ghFound: true, ghSignedIn: null }
  return { ghFound: auth?.missing !== true, ghSignedIn: auth !== null && !auth.missing && auth.code === 0 }
}

// claude counts as found only when Got6 can start it, so Setup never passes a claude.cmd the Lead cannot run.
async function claudeRunnable(deps: CheckDeps): Promise<Runnable> {
  if (deps.runnable) return deps.runnable("claude")
  return (await deps.find("claude")) !== null ? "found" : "missing"
}

export async function runChecks(deps: CheckDeps): Promise<CheckFacts> {
  const [claude, gh, git] = await Promise.all([claudeRunnable(deps), ghFacts(deps), deps.find("git")])
  return { claudeFound: claude === "found", ...gh, gitFound: git !== null }
}

// One check on its own, so the page can show each as it finishes.
export async function runCheck(id: CheckId, deps: CheckDeps, platform: NodeJS.Platform): Promise<SetupCheck> {
  if (id === "gh") return describeGh(await ghFacts(deps), platform)
  if (id === "agy") return { id, ...(deps.agy ? await deps.agy() : { ok: true, text: "agy not checked.", fix: null, command: null }) }
  if (id === "claude") {
    const found = await claudeRunnable(deps)
    const signedIn = found === "found" && deps.claudeSignedIn ? await deps.claudeSignedIn().catch(() => null) : null
    return describeClaude(found, platform, signedIn)
  }
  if (id === "codex") {
    const file = await deps.find("codex")
    if (file !== null && deps.shimNotInstalled && (await deps.shimNotInstalled("codex", file).catch(() => false))) return CODEX_NOT_INSTALLED
    const signedIn = file !== null && deps.codexSignedIn ? await deps.codexSignedIn().catch(() => null) : null
    return describeCodex(file !== null, signedIn)
  }
  return describeGit((await deps.find("git")) !== null, platform)
}

function ghInstall(platform: NodeJS.Platform): string | null {
  if (platform === "win32") return "winget install --id GitHub.cli -e"
  return platform === "darwin" ? "brew install gh" : null
}

function gitInstall(platform: NodeJS.Platform): string | null {
  if (platform === "win32") return "winget install --id Git.Git -e"
  return platform === "darwin" ? "brew install git" : null
}

const OK = { ok: true, fix: null, command: null }

// signedIn null: not known, so only PATH counts.
function describeClaude(found: boolean | Runnable, platform: NodeJS.Platform, signedIn: boolean | null = null): SetupCheck {
  if (found === "refused") return { id: "claude", ok: false, text: "claude is only a .cmd file here, which Got6 cannot start.", fix: "Install Claude Code with its native installer, then restart Got6.", command: claudeInstallCommand(platform) }
  if (found === false || found === "missing") return { id: "claude", ok: false, text: "claude not found on PATH.", fix: "Install Claude Code, then open a new terminal.", command: claudeInstallCommand(platform) }
  if (signedIn === false) return { id: "claude", ok: false, text: "claude is not signed in.", fix: "Run claude in a terminal and sign in.", command: "claude" }
  return { id: "claude", text: signedIn === true ? "claude is signed in." : "claude found on PATH.", ...OK }
}

const CODEX_NOT_INSTALLED: SetupCheck = { id: "codex", ok: true, text: "codex is on PATH (mise) but not installed. Optional: it adds Codex agents (beta).", fix: "Install it with mise, then open a new terminal.", command: "mise install" }

// Optional: Codex agents (beta) are offered only when codex is on PATH.
function describeCodex(found: boolean, signedIn: boolean | null): SetupCheck {
  if (!found) return { id: "codex", ok: true, text: "codex not found. Optional: it adds Codex agents (beta).", fix: "Install the Codex CLI to use them, then open a new terminal.", command: "npm install -g @openai/codex" }
  if (signedIn === false) return { id: "codex", ok: false, text: "codex is not signed in.", fix: "Run codex login in a terminal.", command: "codex login" }
  return { id: "codex", text: signedIn === true ? "codex is signed in (beta)." : "codex found on PATH (beta).", ...OK }
}

function describeGh(facts: Pick<CheckFacts, "ghFound" | "ghSignedIn">, platform: NodeJS.Platform): SetupCheck {
  if (!facts.ghFound) return { id: "gh", ok: false, text: "gh not found.", fix: "Install the GitHub CLI (cli.github.com).", command: ghInstall(platform) }
  if (facts.ghSignedIn === null) return { id: "gh", ok: false, text: "gh did not answer in time.", fix: "Check its sign-in in a terminal.", command: "gh auth status" }
  if (!facts.ghSignedIn) return { id: "gh", ok: false, text: "gh is not signed in.", fix: "Sign in to GitHub.", command: "gh auth login" }
  return { id: "gh", text: "gh is signed in.", ...OK }
}

function describeGit(found: boolean, platform: NodeJS.Platform): SetupCheck {
  return found ? { id: "git", text: "git found.", ...OK } : { id: "git", ok: false, text: "git not found.", fix: "Install git (git-scm.com).", command: gitInstall(platform) }
}

export function describeChecks(facts: CheckFacts, platform: NodeJS.Platform): SetupCheck[] {
  return [describeClaude(facts.claudeFound, platform), describeGh(facts, platform), describeGit(facts.gitFound, platform)]
}
