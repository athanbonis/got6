import { randomUUID } from "node:crypto"
import { lstat, open, readFile, rename, stat, unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { cleanPastedPath } from "../../shared/pastedPath.js"
import { stateFileNamed } from "./data/stateFiles.js"
import { stateText } from "./data/stateJson.js"

export interface FolderInfo {
  path: string
  repo: string
  branch: string | null
  isRepo: boolean
}
export type ReadSmall = (file: string) => Promise<string | null>
export type Rename = (from: string, to: string) => Promise<void>

const MAX_PATH_LENGTH = 1024
const MAX_GIT_FILE_BYTES = 512
const DESCRIBE_TIMEOUT_MS = 1000
const SHORT_HASH = 7
const RENAME_ATTEMPTS = 5
const RENAME_RETRY_MS = 20
const HEAD_REF = /^ref: refs\/heads\/(.+)$/
const BRANCH = /^[A-Za-z0-9._/-]{1,200}$/
const HEAD_HASH = /^([0-9a-f]{40}|[0-9a-f]{64})$/
const GITDIR = /^gitdir:\s*(.+)$/
// A UNC share, or on win32 a \\?\ or \\.\ device path, would mean network or pipe access.
const REMOTE = /^(\\\\|\/\/)/
const DEVICE = /^\\\\[?.]\\/

// Reads a regular file of at most maxBytes; anything else, larger or unreadable is null.
export async function readBoundedFile(file: string, maxBytes: number): Promise<string | null> {
  try {
    const info = await stat(file)
    if (!info.isFile() || info.size > maxBytes) return null
    const handle = await open(file, "r")
    try {
      const buffer = Buffer.alloc(maxBytes)
      const { bytesRead } = await handle.read(buffer, 0, maxBytes, 0)
      return buffer.subarray(0, bytesRead).toString("utf8").trim()
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }
}

// The first maxBytes of a regular file (never a link), whatever its size; null when it is not one or can't be read.
export async function readFileHead(file: string, maxBytes: number): Promise<string | null> {
  try {
    const info = await lstat(file)
    if (!info.isFile()) return null
    const handle = await open(file, "r")
    try {
      const buffer = Buffer.alloc(Math.min(maxBytes, info.size))
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
      return buffer.subarray(0, bytesRead).toString("utf8")
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }
}

function readSmallFile(file: string): Promise<string | null> {
  return readBoundedFile(file, MAX_GIT_FILE_BYTES)
}

export function isRemotePath(folder: string): boolean {
  const trimmed = folder.trim()
  return REMOTE.test(trimmed) || (process.platform === "win32" && DEVICE.test(trimmed))
}

export function gitDirTarget(folder: string, content: string | null): string | null {
  const link = GITDIR.exec(content ?? "")
  if (!link) return null
  const target = link[1].trim()
  if (isRemotePath(target)) return null
  const resolved = path.resolve(folder, target)
  return isRemotePath(resolved) ? null : resolved
}

function branchFrom(head: string | null): string | null {
  if (head === null) return null
  const ref = HEAD_REF.exec(head)
  if (ref) {
    const name = ref[1]
    const safe = BRANCH.test(name) && !name.includes("..") && !name.startsWith("-") && !name.startsWith("/")
    return safe ? name : null
  }
  return HEAD_HASH.test(head) ? head.slice(0, SHORT_HASH) : null
}

export async function describeFolder(
  folder: string,
  options: { read?: ReadSmall; timeoutMs?: number } = {},
): Promise<FolderInfo> {
  const read = options.read ?? readSmallFile
  let isRepo = false
  const work = async (): Promise<string | null> => {
    const dotGit = path.join(folder, ".git")
    const info = await stat(dotGit).catch(() => null)
    if (!info || !(info.isDirectory() || info.isFile())) return null
    isRepo = true
    // A worktree's .git is a file naming its real git directory, possibly relative.
    const gitDir = info.isDirectory() ? dotGit : gitDirTarget(folder, await read(dotGit))
    return gitDir === null ? null : branchFrom(await read(path.join(gitDir, "HEAD")))
  }
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), options.timeoutMs ?? DESCRIBE_TIMEOUT_MS)
  })
  try {
    const branch = await Promise.race([work().catch(() => null), timeout])
    return { path: folder, repo: path.basename(folder) || folder, branch, isRepo }
  } finally {
    clearTimeout(timer)
  }
}

export async function isGitCheckout(folder: string): Promise<boolean> {
  try {
    const dotGit = await stat(path.join(folder, ".git"))
    return dotGit.isDirectory() || dotGit.isFile()
  } catch {
    return false
  }
}

export async function isDirectory(folder: string): Promise<boolean> {
  try {
    return (await stat(folder)).isDirectory()
  } catch {
    return false
  }
}

// Absolute and resolved, so it can never start with "-" and be read as an option.
export function normaliseFolder(value: unknown): string | null {
  if (typeof value !== "string") return null
  const cleaned = cleanPastedPath(value)
  if (cleaned.length > MAX_PATH_LENGTH || !path.isAbsolute(cleaned)) return null
  return path.resolve(cleaned)
}


export async function readOptional(file: string): Promise<string | null> {
  try {
    return await readFile(file, "utf8")
  } catch {
    return null
  }
}

function isTransientRenameError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && ["EPERM", "EACCES", "EBUSY"].includes(String(error.code))
}

// On Windows a scanner or indexer can hold the target for a moment right after the last write.
async function renameWithRetry(from: string, to: string, move: Rename): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await move(from, to)
    } catch (error) {
      if (attempt >= RENAME_ATTEMPTS || !isTransientRenameError(error)) throw error
      await new Promise((resolve) => setTimeout(resolve, RENAME_RETRY_MS * attempt))
    }
  }
}

// mode: the file's permissions from its first byte (the temporary file too), for one that holds a secret.
export async function writeAtomically(file: string, text: string, options: { rename?: Rename; mode?: number } = {}): Promise<void> {
  const tmp = `${file}.${randomUUID()}.tmp`
  // A state file gets its version and keeps keys this build does not know (core/data/stateJson.ts).
  const info = stateFileNamed(path.basename(file))
  const body = info === undefined || info.where !== "field" ? text : stateText(info, text, await readOptional(file))
  try {
    await writeFile(tmp, body, options.mode === undefined ? "utf8" : { encoding: "utf8", mode: options.mode })
    await renameWithRetry(tmp, file, options.rename ?? rename)
  } catch (error) {
    await unlink(tmp).catch(() => undefined)
    throw error
  }
}

export function lastSegment(folder: string): string {
  return folder.split(/[\\/]/).filter((part) => part !== "").pop() ?? folder
}

// True when folder is below root (not root itself), by path only.
export function isInsideRoot(root: string, folder: string): boolean {
  const relative = path.relative(root, folder)
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
}
