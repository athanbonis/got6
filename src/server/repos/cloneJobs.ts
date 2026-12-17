import { cloneErrorLine } from "./managedRepo.js"

// The lead's background clones: one per repo at a time, and why a failed one failed. In memory only: a restart
// ends them, and the next attempt starts over. Agent-neutral.

export type CloneJob = { repo: string; spaceId: string }

export interface CloneJobs {
  // False when this repo is already being cloned; nothing is started then.
  start(repo: string, spaceId: string): boolean
  running(repo: string): boolean
  finish(repo: string): void
  // Repos being cloned for a space, for its header.
  forSpace(spaceId: string): string[]
}

export function createCloneJobs(): CloneJobs {
  const jobs = new Map<string, CloneJob>()
  const key = (repo: string): string => repo.trim().toLowerCase()
  return {
    start(repo, spaceId) {
      if (jobs.has(key(repo))) return false
      jobs.set(key(repo), { repo, spaceId })
      return true
    },
    running: (repo) => jobs.has(key(repo)),
    finish: (repo) => void jobs.delete(key(repo)),
    forSpace: (spaceId) => [...jobs.values()].filter((job) => job.spaceId === spaceId).map((job) => job.repo),
  }
}

export type CloneFailureKind = "auth" | "long_paths" | "network" | "disk_full" | "other"

const FAILURES: ReadonlyArray<readonly [CloneFailureKind, RegExp]> = [
  ["long_paths", /filename too long|path too long/i],
  ["disk_full", /no space left|disk full|not enough space/i],
  ["auth", /authentication failed|could not read (username|password)|terminal prompts disabled|interactivity has been disabled|permission denied \(publickey\)|repository not found|requested url returned error: 40[13]/i],
  ["network", /timed out|timeout|could not resolve host|unable to access|connection (reset|refused)|early eof|remote end hung up|rpc failed|etimedout|killed/i],
]

export function classifyCloneFailure(stderr: string): CloneFailureKind {
  return FAILURES.find(([, pattern]) => pattern.test(stderr))?.[0] ?? "other"
}

const PLAIN: Record<CloneFailureKind, string> = {
  auth: "git could not sign in to it",
  long_paths: "a file path in it is too long for this machine",
  network: "the network failed or timed out",
  disk_full: "the disk is full",
  other: "git failed",
}

// A short plain reason, then git's own line.
export function cloneFailureText(stderr: string): string {
  return `${PLAIN[classifyCloneFailure(stderr)]}. git said: ${cloneErrorLine(stderr)}`
}
