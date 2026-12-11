import { lstat, open } from "node:fs/promises"
import path from "node:path"
import type { AgentChanges, ChangeBase, FileDiff } from "../../shared/changes.js"
import { isRemotePath } from "../core/folders.js"
import { scopedBoundedRunner, type BoundedGitRunner } from "../core/git.js"
import { baseCandidates, countText, cutDiff, mergeChanges, newFileDiff, parseLog, parseNameStatus, parseNumstat, parseUntracked, refLabel, type UntrackedFile } from "../core/gitChanges.js"
import { isInside, linkedWorktreePath } from "./worktreeCleanup.js"
import type { WorktreeRecord } from "./worktreeRecords.js"

// Reads a file's first maxBytes; null for anything but a plain file (links are never followed).
export type ReadHead = (file: string, maxBytes: number) => Promise<{ bytes: Buffer; size: number } | null>

export interface ChangesReader {
  // The checkout to read: the agent's own worktree when Got6 made one, else its folder. null when there is none.
  locate(record: WorktreeRecord | null, cwd: string): Promise<string | null>
  // null when the folder is not a git checkout.
  list(folder: string, recordBase: string | null): Promise<AgentChanges | null>
  // Only for a path the list has; "not_found" for any other.
  diff(folder: string, filePath: string, recordBase: string | null): Promise<FileDiff | "not_found" | null>
}

// Read-only git: no locks taken, and no repo setting may start a program (fsmonitor, external diff, textconv, signature check).
const SAFE = ["-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", "-c", "core.quotePath=false", "--no-optional-locks", "--literal-pathspecs"]
// Submodules count by their commit only, so git never runs inside one.
const DIFF = [...SAFE, "diff", "--no-ext-diff", "--no-textconv", "--no-color", "--ignore-submodules=dirty", "-M"]
const SMALL_BYTES = 64 * 1024
const LIST_BYTES = 4 * 1024 * 1024
export const MAX_DIFF_BYTES = 1024 * 1024
const MAX_FILES = 1000
const MAX_COMMITS = 200
// Untracked files counted line by line; the rest show no counts.
const MAX_COUNTED = 200
// The empty tree: a base for a repo with no commit yet.
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"

export const readHead: ReadHead = async (file, maxBytes) => {
  try {
    const info = await lstat(file)
    if (!info.isFile()) return null
    const handle = await open(file, "r")
    try {
      const buffer = Buffer.alloc(Math.min(info.size, maxBytes))
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
      return { bytes: buffer.subarray(0, bytesRead), size: info.size }
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }
}

function usableFolder(folder: string): boolean {
  return folder !== "" && path.isAbsolute(folder) && !isRemotePath(folder)
}

export function createChangesReader(options: { git?: BoundedGitRunner; readHead?: ReadHead } = {}): ChangesReader {
  // One runner per read, so the repo's filter probe runs once per read, not once per git call.
  const gitFor = (): BoundedGitRunner => options.git ?? scopedBoundedRunner()
  const read = options.readHead ?? readHead

  const line = async (git: BoundedGitRunner, cwd: string, args: string[]): Promise<string | null> => {
    const result = await git(cwd, [...SAFE, ...args], SMALL_BYTES).catch(() => null)
    const text = result?.code === 0 ? result.stdout.trim() : ""
    return text === "" ? null : text
  }

  const findBase = async (git: BoundedGitRunner, top: string, recordBase: string | null): Promise<ChangeBase> => {
    const originHead = await line(git, top, ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"])
    const refs = baseCandidates(originHead, recordBase)
    for (const ref of refs) {
      const sha = await line(git, top, ["merge-base", "HEAD", ref])
      if (sha !== null) return { ref: refLabel(ref), sha }
    }
    for (const rev of ["HEAD~^{commit}", "HEAD^{commit}"]) {
      const sha = await line(git, top, ["rev-parse", "--verify", "--quiet", rev])
      if (sha !== null) return { ref: null, sha }
    }
    return { ref: null, sha: EMPTY_TREE }
  }

  const untrackedFile = async (top: string, file: string, counted: boolean): Promise<UntrackedFile> => {
    const full = path.resolve(top, file)
    if (!counted || !isInside(full, top)) return { path: file, counts: null }
    const head = await read(full, MAX_DIFF_BYTES)
    if (head === null) return { path: file, counts: null }
    const counts = countText(head.bytes)
    return { path: file, counts: head.size > MAX_DIFF_BYTES && !counts.binary ? null : counts }
  }

  const list = async (folder: string, recordBase: string | null): Promise<(AgentChanges & { top: string; git: BoundedGitRunner }) | null> => {
    if (!usableFolder(folder)) return null
    const git = gitFor()
    const shown = await line(git, folder, ["rev-parse", "--show-toplevel"])
    if (shown === null) return null
    const top = path.resolve(shown)
    const [branch, base] = await Promise.all([line(git, top, ["symbolic-ref", "--quiet", "--short", "HEAD"]), findBase(git, top, recordBase)])
    const [names, stats, status, log] = await Promise.all([
      git(top, [...DIFF, "--name-status", "-z", base.sha, "--"], LIST_BYTES),
      git(top, [...DIFF, "--numstat", "-z", base.sha, "--"], LIST_BYTES),
      git(top, [...SAFE, "status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=dirty"], LIST_BYTES),
      git(top, [...SAFE, "log", "--no-show-signature", "--no-color", "-z", "--format=%h%x1f%ct%x1f%s", `-n${MAX_COMMITS + 1}`, `${base.sha}..HEAD`, "--"], LIST_BYTES),
    ])
    if (names.code !== 0) return null
    const untrackedPaths = status.code === 0 ? parseUntracked(status.stdout) : []
    const untracked = await Promise.all(untrackedPaths.map((file, index) => untrackedFile(top, file, index < MAX_COUNTED)))
    const files = mergeChanges(parseNameStatus(names.stdout), parseNumstat(stats.code === 0 ? stats.stdout : ""), untracked)
    const commits = log.code === 0 ? parseLog(log.stdout) : []
    const truncated = names.truncated || status.truncated || files.length > MAX_FILES || commits.length > MAX_COMMITS
    return { top, git, branch, base, files: files.slice(0, MAX_FILES), commits: commits.slice(0, MAX_COMMITS), truncated }
  }

  return {
    async locate(record, cwd) {
      if (record === null) return usableFolder(cwd) ? cwd : null
      if (!usableFolder(record.repo)) return null
      const listed = await gitFor()(record.repo, [...SAFE, "worktree", "list", "--porcelain"], LIST_BYTES).catch(() => null)
      const found = listed?.code === 0 ? linkedWorktreePath(listed.stdout, record.branch) : null
      return found !== null && usableFolder(found) ? path.resolve(found) : null
    },

    async list(folder, recordBase) {
      const changes = await list(folder, recordBase)
      if (changes === null) return null
      return { branch: changes.branch, base: changes.base, files: changes.files, commits: changes.commits, truncated: changes.truncated }
    },

    async diff(folder, filePath, recordBase) {
      const changes = await list(folder, recordBase)
      if (changes === null) return null
      const file = changes.files.find((candidate) => candidate.path === filePath)
      if (file === undefined) return "not_found"
      const binary = { path: file.path, binary: true, text: "", cut: false }
      if (file.binary) return binary
      if (file.untracked) {
        const full = path.resolve(changes.top, file.path)
        const head = isInside(full, changes.top) ? await read(full, MAX_DIFF_BYTES) : null
        if (head === null || countText(head.bytes).binary) return binary
        const partial = head.size > head.bytes.length
        const text = head.bytes.toString("utf8")
        // A file read only in part ends on its last whole line.
        const shown = cutDiff(newFileDiff(file.path, partial ? text.slice(0, text.lastIndexOf("\n") + 1) : text), MAX_DIFF_BYTES)
        return { path: file.path, binary: false, text: shown.text, cut: shown.cut || partial }
      }
      const paths = file.oldPath === null ? [file.path] : [file.oldPath, file.path]
      const result = await changes.git(changes.top, [...DIFF, changes.base.sha, "--", ...paths], MAX_DIFF_BYTES)
      if (result.code !== 0) return null
      if (!result.truncated) return { path: file.path, binary: false, text: result.stdout, cut: false }
      const end = result.stdout.lastIndexOf("\n")
      return { path: file.path, binary: false, text: end === -1 ? result.stdout : result.stdout.slice(0, end + 1), cut: true }
    },
  }
}
