import type { BoundedGitRunner } from "../core/git.js"
import { plainPathWord } from "./gitReads.js"

// search_record's repo part: a read-only `git grep` at a release ref, never in a working tree. The ref is the newest v*
// tag, or the first commit on main that bumps package.json past it (the gap between a merge and its tag). Agent-neutral.

export interface RepoRef {
  // What the footer and the searched line show: "v0.16.0", or "main (0.17.0)" for a bump past the tag.
  label: string
  // What git is given: a commit id.
  sha: string
  short: string
  // YYYY-MM-DD of the commit.
  date: string | null
}

export interface RepoHit {
  path: string
  line: number
  text: string
}

const SMALL = 64 * 1024
const MAX_BUMPS = 20
const VERSION = /^v?(\d+)\.(\d+)\.(\d+)/

function parts(version: string): number[] | null {
  const match = VERSION.exec(version)
  return match === null ? null : [Number(match[1]), Number(match[2]), Number(match[3])]
}

// True when a is a later version than b.
export function newerVersion(a: string, b: string): boolean {
  const left = parts(a)
  const right = parts(b)
  if (left === null || right === null) return false
  for (let index = 0; index < 3; index++) if (left[index] !== right[index]) return left[index] > right[index]
  return false
}

const lines = (text: string): string[] => text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "")

function packageVersion(text: string): string | null {
  try {
    const parsed: unknown = JSON.parse(text)
    return typeof parsed === "object" && parsed !== null && "version" in parsed && typeof parsed.version === "string" ? parsed.version : null
  } catch {
    return null
  }
}

async function out(git: BoundedGitRunner, cwd: string, args: string[], max = SMALL): Promise<string | null> {
  const run = await git(cwd, args, max)
  return run.code === 0 ? run.stdout : null
}

async function describe(git: BoundedGitRunner, cwd: string, label: string, rev: string): Promise<RepoRef | null> {
  const found = lines((await out(git, cwd, ["log", "-1", "--format=%H %h %cs", rev])) ?? "")[0]?.split(" ")
  if (found === undefined || found.length < 3) return null
  return { label, sha: found[0], short: found[1], date: found[2] }
}

// null when the repo has no v* tag, or git can't read it.
export async function releaseRef(git: BoundedGitRunner, cwd: string): Promise<RepoRef | null> {
  const tags = lines((await out(git, cwd, ["tag", "--list", "v[0-9]*", "--sort=-v:refname"])) ?? "")
  const tag = tags.find((name) => parts(name) !== null)
  if (tag === undefined) return null
  const tagged = await describe(git, cwd, tag, `refs/tags/${tag}^{commit}`)
  if (tagged === null) return null
  for (const main of ["refs/remotes/origin/main", "refs/heads/main"]) {
    const bumps = lines((await out(git, cwd, ["log", "--format=%H", "--reverse", `--max-count=${MAX_BUMPS}`, `refs/tags/${tag}..${main}`, "--", "package.json"])) ?? "")
    for (const sha of bumps) {
      const version = packageVersion((await out(git, cwd, ["show", `${sha}:package.json`])) ?? "")
      if (version !== null && newerVersion(version, tag)) return (await describe(git, cwd, `main (${version})`, sha)) ?? tagged
    }
  }
  return tagged
}

// A path inside the repo, as git takes it: plain words, forward slashes.
export function plainPrefix(prefix: string): boolean {
  return prefix.length <= 200 && !prefix.includes("\0") && !/[\r\n]/.test(prefix) && !prefix.startsWith("-") && !prefix.startsWith(":") && plainPathWord(prefix)
}

// Lines at the ref where every word is there, any case, as plain text. limit lines at most.
export async function grepAt(git: BoundedGitRunner, cwd: string, ref: RepoRef, words: readonly string[], prefix: string | null, limit: number): Promise<RepoHit[] | null> {
  const patterns = words.flatMap((word, index) => (index === 0 ? ["-e", word] : ["--and", "-e", word]))
  const run = await git(cwd, ["grep", "-n", "-I", "-F", "-i", "--no-color", ...patterns, ref.sha, "--", ...(prefix === null || prefix === "" ? [] : [prefix])], 256 * 1024)
  // 1: no match.
  if (run.code !== 0 && run.code !== 1) return null
  const hits: RepoHit[] = []
  for (const line of run.stdout.split(/\r?\n/)) {
    if (hits.length >= limit) break
    const match = /^[0-9a-f]{40}:(.+?):(\d+):(.*)$/.exec(line)
    if (match !== null) hits.push({ path: match[1], line: Number(match[2]), text: match[3] })
  }
  return hits
}
