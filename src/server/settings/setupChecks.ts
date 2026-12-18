import { stat } from "node:fs/promises"
import path from "node:path"
import { setupCheck, type CheckAccount, type SetupCheck, type CheckId } from "../../shared/firstRun.js"
import type { Runnable } from "../../shared/toolAnswer.js"
import type { GhResult, GhRunner } from "../core/gh.js"
import { CLAUDE_LINK, claudeInstallCommand } from "../engine/claude/claudeInstall.js"
import { CODEX_LINK, codexInstallCommand } from "../engine/codex/codexInstall.js"
import { GH_AUTH_JSON_ARGS, GH_AUTH_PLAIN_ARGS, isOldGh, readGhAuth } from "./ghAuthStatus.js"
import { installHelp, type LinuxFamily } from "./installCommands.js"

// Read-only checks for the first-run setup. The only claude run is its own read-only status command, for the account.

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
  // null: gh gave no answer (timeout, rate limit, network), so sign-in is not known.
  ghSignedIn: boolean | null
  gitFound: boolean
}

export type { Runnable }

export interface CheckDeps {
  find: (name: string) => Promise<string | null>
  // Whether Got6 itself can start the program the way it runs agents (no shell). Without it, only find is used.
  runnable?: (name: string) => Runnable
  gh: GhRunner
  // Whether claude is signed in; null when unknown. Without it only PATH is checked.
  claudeSignedIn?: () => Promise<boolean | null>
  // The optional agy row (Antigravity, beta), from its own adapter; without it, agy is not checked.
  agy?: () => Promise<SetupCheck>
  // The same for codex (beta); only whether its login file exists.
  codexSignedIn?: () => Promise<boolean | null>
  // Whether the file found on PATH is a shim (mise) whose tool is not installed; never runs the shim.
  shimNotInstalled?: (name: string, file: string) => Promise<boolean>
  // Who Claude is signed in as, from its own status command, which prints no token. Asked only when the account is wanted.
  claudeAccount?: () => Promise<ClaudeAnswer | null>
  // gh signs in from a token in our environment, so the name in its config may be someone else's.
  ghTokenInEnv?: boolean
  // Which Linux, for the install commands; null when not known.
  linux?: LinuxFamily | null
  // Override for tests; the default keeps a stuck gh from holding up setup.
  ghTimeoutMs?: number
}

export interface ClaudeAnswer {
  loggedIn: boolean
  email: string | null
  plan: string | null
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

// Signs that a plain `gh auth status` failed for a reason other than being signed out.
const NOT_A_SIGN_OUT = /rate limit|HTTP 403|timed? ?out|network|connection|could not resolve/i

async function askGh(gh: GhRunner): Promise<boolean | null | "missing"> {
  const answer = await gh(GH_AUTH_JSON_ARGS)
  if (answer.missing) return "missing"
  if (!isOldGh(answer)) return readGhAuth(answer)
  // gh too old for --json: ask the plain way.
  const plain = await gh(GH_AUTH_PLAIN_ARGS)
  if (plain.missing) return "missing"
  if (plain.code === 0) return true
  return NOT_A_SIGN_OUT.test(plain.stderr + plain.stdout) ? null : false
}

// Whether gh is signed in: true, false (no account or a 401), null (no answer: rate limit, network, timeout), or "missing".
export async function ghAuth(gh: GhRunner, timeoutMs: number = GH_CHECK_TIMEOUT_MS): Promise<boolean | null | "missing"> {
  return withTimeout<boolean | null | "missing">(
    askGh(gh).catch(() => null),
    timeoutMs,
    null,
  )
}

async function ghFacts(deps: CheckDeps): Promise<Pick<CheckFacts, "ghFound" | "ghSignedIn">> {
  if ((await deps.find("gh")) === null) return { ghFound: false, ghSignedIn: false }
  // `gh auth status` only reads gh's own sign-in state.
  const auth = await ghAuth(deps.gh, deps.ghTimeoutMs ?? GH_CHECK_TIMEOUT_MS)
  if (auth === "missing") return { ghFound: false, ghSignedIn: false }
  return { ghFound: true, ghSignedIn: auth }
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

// gh's own config names the account; it prints only that, never a token, and asks no network.
async function ghAccount(deps: CheckDeps): Promise<CheckAccount | null> {
  if (deps.ghTokenInEnv === true) return null
  const answer = await withTimeout<GhResult | null>(deps.gh(["config", "get", "-h", "github.com", "user"]).catch(() => null), deps.ghTimeoutMs ?? GH_CHECK_TIMEOUT_MS, null)
  const name = answer !== null && answer.code === 0 ? answer.stdout.trim() : ""
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name) ? { name, plan: null } : null
}

const CLAUDE_ACCOUNT_TIMEOUT_MS = 8000

// One check on its own, so the page can show each as it finishes. account: also say who is signed in.
export async function runCheck(id: CheckId, deps: CheckDeps, platform: NodeJS.Platform, want: { account: boolean } = { account: false }): Promise<SetupCheck> {
  const linux = deps.linux ?? null
  if (id === "gh") {
    const check = describeGh(await ghFacts(deps), platform, linux)
    return want.account && check.state === "ready" ? { ...check, account: await ghAccount(deps) } : check
  }
  if (id === "agy") return deps.agy ? deps.agy() : setupCheck(id, "missing", "agy not checked.")
  if (id === "claude") {
    const found = await claudeRunnable(deps)
    const signedIn = found === "found" && deps.claudeSignedIn ? await deps.claudeSignedIn().catch(() => null) : null
    if (found !== "found" || signedIn === false || !want.account || !deps.claudeAccount) return describeClaude(found, platform, signedIn)
    const answer = await withTimeout(deps.claudeAccount().catch(() => null), CLAUDE_ACCOUNT_TIMEOUT_MS, null)
    // Claude's own answer settles a sign-in that could not be told from its files (macOS keeps it in the Keychain).
    const check = describeClaude(found, platform, signedIn ?? answer?.loggedIn ?? null)
    return check.state === "ready" && answer?.loggedIn === true && answer.email !== null ? { ...check, account: { name: answer.email, plan: answer.plan } } : check
  }
  if (id === "codex") {
    const file = await deps.find("codex")
    if (file !== null && deps.shimNotInstalled && (await deps.shimNotInstalled("codex", file).catch(() => false))) return CODEX_NOT_INSTALLED
    const signedIn = file !== null && deps.codexSignedIn ? await deps.codexSignedIn().catch(() => null) : null
    return describeCodex(file !== null, signedIn, platform)
  }
  return describeGit((await deps.find("git")) !== null, platform, linux)
}

// signedIn null: not known, so only PATH counts.
function describeClaude(found: Runnable, platform: NodeJS.Platform, signedIn: boolean | null = null): SetupCheck {
  if (found === "refused") return setupCheck("claude", "failed", "claude is only a .cmd file here, which Got6 cannot start.", { fix: "Install Claude Code with its native installer, then check again.", command: claudeInstallCommand(platform), link: CLAUDE_LINK })
  if (found === "missing") return setupCheck("claude", "missing", "claude not found on PATH.", { fix: "Install Claude Code, then open a new terminal.", command: claudeInstallCommand(platform), link: CLAUDE_LINK })
  if (signedIn === false) return setupCheck("claude", "sign-in", "claude is not signed in.", { fix: "Run claude in a terminal and sign in.", command: "claude" })
  return setupCheck("claude", "ready", signedIn === true ? "claude is signed in." : "claude found on PATH.")
}

const CODEX_NOT_INSTALLED: SetupCheck = setupCheck("codex", "missing", "codex is on PATH (mise) but not installed.", { fix: "Install it with mise, then open a new terminal.", command: "mise install" })

// Codex agents (beta) are offered only when codex is on PATH.
function describeCodex(found: boolean, signedIn: boolean | null, platform: NodeJS.Platform): SetupCheck {
  if (!found) return setupCheck("codex", "missing", "codex not found.", { fix: "Install the Codex CLI, then open a new terminal.", command: codexInstallCommand(platform), link: CODEX_LINK })
  if (signedIn === false) return setupCheck("codex", "sign-in", "codex is not signed in.", { fix: "Run codex login in a terminal.", command: "codex login" })
  return setupCheck("codex", "ready", signedIn === true ? "codex is signed in (beta)." : "codex found on PATH (beta).")
}

function describeGh(facts: Pick<CheckFacts, "ghFound" | "ghSignedIn">, platform: NodeJS.Platform, linux: LinuxFamily | null): SetupCheck {
  if (!facts.ghFound) return setupCheck("gh", "missing", "gh not installed. Optional: adds PR and CI status.", { fix: "Install the GitHub CLI (cli.github.com).", ...installHelp("gh", platform, linux) })
  if (facts.ghSignedIn === null) return setupCheck("gh", "no-answer", "gh could not check its sign-in.", { fix: "Check its sign-in in a terminal.", command: "gh auth status" })
  if (!facts.ghSignedIn) return setupCheck("gh", "sign-in", "gh is not signed in.", { fix: "Sign in to GitHub.", command: "gh auth login" })
  return setupCheck("gh", "ready", "gh is signed in.")
}

function describeGit(found: boolean, platform: NodeJS.Platform, linux: LinuxFamily | null): SetupCheck {
  return found ? setupCheck("git", "ready", "git found.") : setupCheck("git", "missing", "git not found.", { fix: "Install git (git-scm.com).", ...installHelp("git", platform, linux) })
}

export function describeChecks(facts: CheckFacts, platform: NodeJS.Platform, linux: LinuxFamily | null = null): SetupCheck[] {
  return [describeClaude(facts.claudeFound ? "found" : "missing", platform), describeGh(facts, platform, linux), describeGit(facts.gitFound, platform, linux)]
}
