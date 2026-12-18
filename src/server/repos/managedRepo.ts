import { mkdir, readdir, realpath, rename, rm, rmdir, stat } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { readEnv } from "../core/env.js"
import { cloneUrl, remoteRepoSpec, sameRepo, type RepoSpec } from "../../shared/repoSpec.js"
import type { GitRunner } from "../core/git.js"
import { isInsideRoot } from "../core/folders.js"
import type { CloneSources } from "./repoTrustPolicy.js"

export type CloneError = "other_remote" | "auth" | "clone_failed"
// stderr: git's output for a failed clone, so a caller can say why.
export type EnsureResult = { ok: true; path: string; cloned: boolean } | { ok: false; error: CloneError; stderr?: string }
// What is at the target folder now.
export type TargetState = { kind: "missing" } | { kind: "other" } | { kind: "repo"; remote: string | null }

const AUTH_FAILURE = /authentication failed|could not read (username|password)|terminal prompts disabled|permission denied \(publickey\)|repository not found|requested url returned error: 40[13]|interactivity has been disabled/i

export function resolveManagedRoot(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string {
  const chosen = readEnv(env, "GOT6_WORKSPACE")?.trim()
  return chosen ? path.resolve(chosen) : path.join(home, "Got6")
}

export function repoTarget(root: string, spec: RepoSpec): string {
  return path.join(root, spec.org, spec.repo)
}

// Follows links and junctions, so a folder that only looks inside the root is refused.
export async function isReallyInsideRoot(root: string, folder: string): Promise<boolean> {
  const [realRoot, realFolder] = await Promise.all([realpath(root).catch(() => null), realpath(folder).catch(() => null)])
  return realRoot !== null && realFolder !== null && isInsideRoot(realRoot, realFolder)
}

export async function isReallyInsideAnyRoot(roots: readonly (string | undefined)[], folder: string): Promise<boolean> {
  for (const root of roots) if (root !== undefined && (await isReallyInsideRoot(root, folder))) return true
  return false
}

// Agents in the managed folder always get their own worktree when their kind can make one.
export function usesWorktree(asked: boolean, supported: boolean, cwd: string, root: string | undefined): boolean {
  if (asked) return true
  return supported && root !== undefined && isInsideRoot(root, cwd)
}

// Reuse only a checkout of the same GitHub repo; never clone over anything else.
export function reuseDecision(state: TargetState, spec: RepoSpec): "clone" | "reuse" | "refuse" {
  if (state.kind === "missing") return "clone"
  if (state.kind === "other" || state.remote === null) return "refuse"
  const remote = remoteRepoSpec(state.remote)
  return remote !== null && sameRepo(remote, spec) ? "reuse" : "refuse"
}

// GitHub answers "not found" for a private repo without access, so that counts as a sign-in problem.
export function cloneErrorOf(stderr: string): "auth" | "clone_failed" {
  return AUTH_FAILURE.test(stderr) ? "auth" : "clone_failed"
}

export async function targetState(target: string, git: GitRunner): Promise<TargetState> {
  const info = await stat(target).catch(() => null)
  if (info === null) return { kind: "missing" }
  if (!info.isDirectory()) return { kind: "other" }
  // An empty folder, say from an earlier failed attempt, is fine to clone into.
  if ((await readdir(target)).length === 0) return { kind: "missing" }
  const dotGit = await stat(path.join(target, ".git")).catch(() => null)
  if (dotGit === null) return { kind: "other" }
  const result = await git(target, ["remote", "get-url", "origin"])
  return { kind: "repo", remote: result.code === 0 ? result.stdout.trim() : null }
}

// For the server log: git's first "error:" line (the cause, e.g. "Filename too long") and its last line.
export function cloneErrorLine(stderr: string): string {
  const lines = stderr.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const last = lines.at(-1) ?? "no error output"
  const first = lines.find((line) => line.startsWith("error:"))
  return first === undefined || first === last ? last : `${first} / ${last}`
}

// Whether the repo is already there to reuse, so no clone is needed.
export async function repoPresent(root: string, spec: RepoSpec, git: GitRunner): Promise<boolean> {
  return reuseDecision(await targetState(repoTarget(root, spec), git), spec) === "reuse"
}

// Clones into a side folder first, so a killed clone never leaves a half checkout at the target.
// core.longpaths is set in the clone (owner, 2 Dec): deep repos fail on Windows' 260-character limit without it.
export async function ensureRepo(root: string, spec: RepoSpec, git: GitRunner, log: (line: string) => void = console.error): Promise<EnsureResult> {
  const target = repoTarget(root, spec)
  const state = await targetState(target, git)
  const decision = reuseDecision(state, spec)
  if (decision === "reuse") return { ok: true, path: target, cloned: false }
  if (decision === "refuse") return { ok: false, error: "other_remote" }

  const parent = path.dirname(target)
  // "~" is never in a repo name, so this cannot be another clone.
  const staging = path.join(parent, `.${spec.repo}~cloning`)
  await mkdir(parent, { recursive: true })
  await rm(staging, { recursive: true, force: true })
  const result = await git(parent, ["clone", "-c", "core.longpaths=true", "--", cloneUrl(spec), staging])
  if (result.code !== 0) {
    log(`Clone of ${spec.org}/${spec.repo} failed: ${cloneErrorLine(result.stderr)}`)
    await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    return { ok: false, error: cloneErrorOf(result.stderr), stderr: result.stderr }
  }
  // Only an empty folder can be in the way here; rmdir never removes anything else.
  await rmdir(target).catch(() => undefined)
  await rename(staging, target)
  return { ok: true, path: target, cloned: true }
}

export interface ManagedWorkspace {
  // The folder Got6 clones into; see resolveManagedRoot.
  root: string
  git: GitRunner
}

export type CloneResult = EnsureResult | { ok: false; error: "cloning" }
export type Cloner = (spec: RepoSpec) => Promise<CloneResult>

// A second request for a repo already being cloned is refused, not queued. sources: where each fresh clone came from;
// a reused folder adds nothing, as Got6 did not make it this run.
export function createCloner(managed: ManagedWorkspace, sources?: CloneSources): Cloner {
  const cloning = new Set<string>()
  return async (spec) => {
    const key = repoTarget(managed.root, spec).toLowerCase()
    if (cloning.has(key)) return { ok: false, error: "cloning" }
    cloning.add(key)
    try {
      const result = await ensureRepo(managed.root, spec, managed.git)
      if (result.ok && result.cloned) sources?.record(result.path, spec)
      return result
    } catch {
      return { ok: false, error: "clone_failed" }
    } finally {
      cloning.delete(key)
    }
  }
}
