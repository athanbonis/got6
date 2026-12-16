import { lstat, realpath } from "node:fs/promises"
import path from "node:path"
import { remoteRepoSpec } from "../../shared/repoSpec.js"
import { redactKeyShapes } from "../core/keyShapes.js"
import { deployLike, publishable, secretLooking } from "./autoText.js"
import type { GhIntent } from "./autoGh.js"
import type { GitIntent } from "./autoGit.js"
import type { Resolved } from "./commandProgram.js"
import type { CommandRunner } from "./commandRunner.js"
import { readLeadFile } from "./leadReadFile.js"

// What an Auto command will really do, worked out from the repo with git's own answers, before it may run with no card.
// Each check says "surely fine" or null (a card). It also gives back the arguments to run: a --body-file is read here and
// handed over as the text itself, so what was checked is what is used. Nothing here writes or starts anything but git, with
// the safe read environment.

export interface AutoCtx {
  git: Extract<Resolved, { ok: true }>
  folder: string
  // The environment for the checks: reads only (no hooks, no locks).
  env: Record<string, string>
  runner: CommandRunner
  roots: readonly string[]
  // The "org/repo" Got6 knows for this repo from its own records (never from the folder's own remote); null for none.
  knownRepo: (folders: readonly string[]) => string | null
}

type Out = { code: number | null; text: string } | null

// By bytes, not characters: one argument is at most 128 KB on Linux, and a whole command line about 32,000 characters on Windows.
export const maxTextBytes = (platform: string): number => (platform === "win32" ? 20_000 : 100_000)

const lines = (text: string): string[] => text.split("\n").map((line) => line.trim()).filter((line) => line !== "")
const names = (text: string): string[] => text.split("\0").filter((name) => name !== "")

async function git(ctx: AutoCtx, args: string[]): Promise<Out> {
  const result = await ctx.runner.run({ file: ctx.git.launch.file, argv0: ctx.git.calledAs, args: [...ctx.git.launch.prefix, ...args], cwd: ctx.folder, env: ctx.env, timeoutMs: 15_000, maxChars: 1_000_000, signal: new AbortController().signal })
  return result.end === "exit" && result.cut === 0 ? { code: result.code, text: result.output } : null
}

async function ok(ctx: AutoCtx, args: string[]): Promise<string | null> {
  const out = await git(ctx, args)
  return out !== null && out.code === 0 ? out.text : null
}

// No file in the list looks like a secret. A list that can't be worked out is not fine.
async function cleanList(ctx: AutoCtx, args: string[]): Promise<boolean> {
  const text = await ok(ctx, args)
  return text !== null && !names(text).some(secretLooking)
}

// The one remote is "origin", and it (to fetch from and to push to, as git resolves it) is the repo Got6 knows.
async function originKnown(ctx: AutoCtx): Promise<string | null> {
  const top = await ok(ctx, ["rev-parse", "--show-toplevel"])
  if (top === null) return null
  const toplevel = top.trim()
  const known = ctx.knownRepo([toplevel, await realpath(toplevel).catch(() => toplevel)])
  if (known === null) return null
  const remotes = await ok(ctx, ["remote"])
  if (remotes === null || lines(remotes).join() !== "origin") return null
  for (const extra of [[], ["--push"]]) {
    const urls = await ok(ctx, ["remote", "get-url", ...extra, "--all", "origin"])
    const list = urls === null ? [] : lines(urls)
    const spec = list.length === 1 ? remoteRepoSpec(list[0] as string) : null
    if (spec === null || `${spec.org}/${spec.repo}`.toLowerCase() !== known.toLowerCase()) return null
  }
  return known
}

// A fetch only fills origin's own remote-tracking branches, never a local branch.
async function fetchIsPlain(ctx: AutoCtx): Promise<boolean> {
  const out = await git(ctx, ["config", "--get-all", "remote.origin.fetch"])
  if (out === null || (out.code !== 0 && out.code !== 1)) return false
  return lines(out.text).every((line) => line === "+refs/heads/*:refs/remotes/origin/*")
}

async function refExists(ctx: AutoCtx, ref: string): Promise<boolean> {
  const out = await git(ctx, ["rev-parse", "--verify", "--quiet", ref])
  return out !== null && out.code === 0
}

export async function gitChecks(intent: GitIntent, args: readonly string[], ctx: AutoCtx): Promise<string[] | null> {
  switch (intent.kind) {
    case "add": {
      const where = intent.specs.length > 0 ? ["--", ...intent.specs] : ["--", ":/"]
      const list = ["ls-files", "-z", "-m", ...(intent.update ? [] : ["-o", "--exclude-standard"]), ...where]
      return (await cleanList(ctx, list)) ? [...args] : null
    }
    case "commit": {
      const staged = ["diff", "--cached", "--name-only", "-z", "--no-renames"]
      if (!(await cleanList(ctx, staged)) || (intent.all && !(await cleanList(ctx, ["diff", "--name-only", "-z", "--no-renames"])))) return null
      if (intent.messages.some((text) => redactKeyShapes(text) !== text)) return null
      if (intent.file === null) return [...args]
      const text = await bodyText(intent.file, ctx.roots, false)
      return text === null ? null : inlineFile(args, text, { "-F": "-m", "--file": "--message" })
    }
    case "fetch":
      return (await originKnown(ctx)) !== null && (await fetchIsPlain(ctx)) ? [...args] : null
    case "branch":
      return [...args]
    case "switch": {
      if (intent.create) return [...args]
      if (!(await refExists(ctx, `refs/heads/${intent.name}`))) return null
      if (intent.via === "switch") return [...args]
      // checkout takes a word for a file too: no file or tag of that name.
      if (await refExists(ctx, `refs/tags/${intent.name}`)) return null
      if (await lstat(path.join(ctx.folder, intent.name)).then(() => true, () => false)) return null
      const tracked = await ok(ctx, ["ls-files", "-z", "--", intent.name])
      return tracked !== null && tracked === "" ? [...args] : null
    }
    case "push": {
      if (deployLike(intent.branch) || (await originKnown(ctx)) === null) return null
      if (!(await refExists(ctx, `refs/heads/${intent.branch}`)) || (await refExists(ctx, `refs/tags/${intent.branch}`))) return null
      // The commits that would go and are not on origin yet must not add a secret-looking file.
      const sent = ["log", "--no-renames", "--diff-filter=ACMR", "--name-only", "-z", "--format=", `refs/heads/${intent.branch}`, "--not", "--remotes=origin"]
      return (await cleanList(ctx, sent)) ? [...args] : null
    }
  }
}

// gh uses the repo of the one remote; it must be the known one, and -R may only say the same.
async function ghRepoKnown(ctx: AutoCtx, intent: GhIntent): Promise<boolean> {
  const known = await originKnown(ctx)
  if (known === null) return false
  if (intent.repo !== null && intent.repo.toLowerCase() !== known.toLowerCase()) return false
  const out = await git(ctx, ["config", "--get-all", "remote.origin.gh-resolved"])
  if (out === null || (out.code !== 0 && out.code !== 1)) return false
  return lines(out.text).every((line) => line === "base" || line.toLowerCase() === known.toLowerCase())
}

// A text file for a body or a message: in the notes or an approved folder, not hidden, not secret-looking, nothing a bot may act on.
async function bodyText(file: string, roots: readonly string[], bot: boolean): Promise<string | null> {
  const base = path.basename(file)
  if (base.startsWith(".") || secretLooking(base)) return null
  const read = await readLeadFile(file, roots)
  if (!read.ok || Buffer.byteLength(read.text, "utf8") > maxTextBytes(process.platform) || redactKeyShapes(read.text) !== read.text) return null
  return bot && !publishable(read.text) ? null : read.text
}

// --body-file <file> and -F <file> become the text itself.
function inlineFile(args: readonly string[], text: string, rename: Record<string, string>): string[] {
  const out: string[] = []
  for (let at = 0; at < args.length; at += 1) {
    const word = args[at] as string
    const eq = word.indexOf("=")
    const name = eq > 0 ? word.slice(0, eq) : word
    const to = Object.hasOwn(rename, name) ? rename[name] : undefined
    if (to === undefined) out.push(word)
    else if (eq > 0) out.push(`${to}=${text}`)
    else {
      out.push(to, text)
      at += 1
    }
  }
  return out
}

export async function ghChecks(intent: GhIntent, args: readonly string[], ctx: AutoCtx): Promise<string[] | null> {
  if (!(await ghRepoKnown(ctx, intent))) return null
  if (!intent.texts.every(publishable)) return null
  if (intent.bodyFile === null) return [...args]
  const text = await bodyText(intent.bodyFile, ctx.roots, true)
  return text === null ? null : inlineFile(args, text, { "--body-file": "--body", "-F": "--body" })
}
