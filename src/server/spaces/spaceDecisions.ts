import { closeSync, existsSync, fstatSync, openSync, readSync } from "node:fs"
import { appendFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { DECISIONS_FILE, DECISIONS_HEADER, decisionLine, parseEntries, type DecisionEntry } from "./decisionLog.js"
import { fileHash, lineHash, type KnownHashes } from "./decisionRows.js"
import { isSpaceFolderPath } from "./folderSpaces.js"
import { notebookFileName } from "../handover/notebooks.js"

// A space's decisions file: DECISIONS.md in a plain space folder, else decisions/<space id>.md in the data folder.
// Got6 only appends, one write at a time; the owner may edit the file by hand. Agent-neutral.

export interface SpaceDecisions {
  // The file for a space; home is its folder when it has one.
  fileFor(workspaceId: string, home: string | null): string
  append(file: string, entry: DecisionEntry): Promise<void>
  // Sync, for the first prompt that is decided before its first await; "" when there is no file.
  readNow(file: string): string
  // The whole file for the log view; null when there is none; throws when it can't be read.
  readAll(file: string): Promise<string | null>
  // The decisions files in the data folder (a plain space's own file is found through its space).
  list(): Promise<string[]>
  // What Got6 saw when it last wrote the file; null when it never has.
  known(file: string): Promise<KnownHashes | null>
}

// After Got6 writes a line: a file it had not written before starts from the lines already there (trusted), then adds the new one.
function nextKnown(prev: KnownHashes | null, before: string, line: string, after: string): KnownHashes {
  const lines = prev?.lines ?? parseEntries(before).map((entry) => lineHash(entry.line))
  return { lines: [...lines, lineHash(line)], file: fileHash(after) }
}

// Only the end of a big file is read: the readers want the newest lines.
const MAX_READ = 256 * 1024

// A plain space folder: inside <root>/spaces and no git checkout.
function plainFolder(managedRoot: string | undefined, home: string | null): home is string {
  return managedRoot !== undefined && home !== null && isSpaceFolderPath(managedRoot, home) && !existsSync(path.join(home, ".git"))
}

function readTail(file: string): string {
  let fd: number
  try {
    fd = openSync(file, "r")
  } catch {
    return ""
  }
  try {
    const size = fstatSync(fd).size
    const length = Math.min(size, MAX_READ)
    const buffer = Buffer.alloc(length)
    readSync(fd, buffer, 0, length, size - length)
    const text = buffer.toString("utf8")
    // A cut start may split a line; drop it.
    return size > length ? text.slice(text.indexOf("\n") + 1) : text
  } catch {
    return ""
  } finally {
    closeSync(fd)
  }
}

// Calls run in order, one at a time; a failed one does not stop the next.
function oneAtATime(): <T>(task: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve()
  return (task) => {
    const next = last.then(task, task)
    last = next.catch(() => undefined)
    return next
  }
}

const HASHES_FILE = "decision-hashes.json"

async function readOptional(file: string): Promise<string | null> {
  try {
    return await readFile(file, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    throw error
  }
}

function isKnown(value: unknown): value is KnownHashes {
  return typeof value === "object" && value !== null && typeof (value as KnownHashes).file === "string" && Array.isArray((value as KnownHashes).lines) && (value as KnownHashes).lines.every((line) => typeof line === "string")
}

export function diskSpaceDecisions(dataDir: string, managedRoot: string | undefined): SpaceDecisions {
  const queue = oneAtATime()
  const hashesPath = path.join(dataDir, HASHES_FILE)
  // The hashes file, read once; a missing or broken one means nothing is known (nothing is marked edited).
  let hashes: Promise<Map<string, KnownHashes>> | null = null
  const loadHashes = (): Promise<Map<string, KnownHashes>> => {
    hashes ??= readOptional(hashesPath)
      .then((text) => {
        const parsed: unknown = text === null ? {} : JSON.parse(text)
        const map = new Map<string, KnownHashes>()
        if (typeof parsed === "object" && parsed !== null) for (const [file, value] of Object.entries(parsed)) if (isKnown(value)) map.set(file, value)
        return map
      })
      .catch(() => new Map<string, KnownHashes>())
    return hashes
  }
  return {
    fileFor: (workspaceId, home) => (plainFolder(managedRoot, home) ? path.join(home, DECISIONS_FILE) : path.join(dataDir, "decisions", notebookFileName(workspaceId))),
    append: (file, entry) =>
      queue(async () => {
        await mkdir(path.dirname(file), { recursive: true })
        // A new file gets the header; an existing one is never rewritten.
        await writeFile(file, DECISIONS_HEADER, { encoding: "utf8", flag: "wx" }).catch((error: unknown) => {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
        })
        const map = await loadHashes()
        const before = map.has(file) ? "" : ((await readOptional(file)) ?? "")
        const line = decisionLine(entry)
        await appendFile(file, `${line}\n`, "utf8")
        const after = (await readOptional(file)) ?? ""
        map.set(file, nextKnown(map.get(file) ?? null, before, line, after))
        // A failed save only means later lines are not checked.
        await writeFile(hashesPath, JSON.stringify(Object.fromEntries(map)), "utf8").catch(() => undefined)
      }),
    readNow: readTail,
    readAll: readOptional,
    list: async () => {
      const folder = path.join(dataDir, "decisions")
      const names = await readdir(folder).catch((error: unknown) => {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
        throw error
      })
      return names.filter((name) => name.endsWith(".md")).map((name) => path.join(folder, name))
    },
    known: async (file) => (await loadHashes()).get(file) ?? null,
  }
}

export function memorySpaceDecisions(managedRoot?: string): SpaceDecisions & { files: Map<string, string> } {
  const files = new Map<string, string>()
  const hashes = new Map<string, KnownHashes>()
  return {
    files,
    fileFor: (workspaceId, home) => (managedRoot !== undefined && home !== null && isSpaceFolderPath(managedRoot, home) ? path.join(home, DECISIONS_FILE) : path.join("decisions", notebookFileName(workspaceId))),
    append: async (file, entry) => {
      const line = decisionLine(entry)
      const before = files.get(file)
      const after = `${before ?? DECISIONS_HEADER}${line}\n`
      files.set(file, after)
      hashes.set(file, nextKnown(hashes.get(file) ?? null, before ?? "", line, after))
    },
    readNow: (file) => files.get(file) ?? "",
    readAll: async (file) => files.get(file) ?? null,
    list: async () => [...files.keys()].filter((file) => path.dirname(file) === "decisions"),
    known: async (file) => hashes.get(file) ?? null,
  }
}
