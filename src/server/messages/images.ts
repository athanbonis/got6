import { randomBytes } from "node:crypto"
import type { Dirent } from "node:fs"
import { constants } from "node:fs"
import { copyFile, lstat, mkdir, readFile, readdir, stat, unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { IMAGE_EXTENSIONS, MAX_ATTACHMENT_BYTES, imageKindOf, isImageId, isTextKind, type FileKind } from "../../shared/imageId.js"
import type { GitRunner } from "../core/git.js"
import { looksLikeHtml, looksLikePdf, looksLikeText, sniffImage } from "../core/imageType.js"
import { excludeLocally } from "../core/localExclude.js"

export type SaveResult = { ok: true; id: string } | { ok: false; error: "not_an_image" | "too_large" }

export interface ImageStore {
  // as: a file kind the client says it is (html, pdf, txt, md, json, csv); the bytes must really be that. Without it, a picture.
  save(bytes: Buffer, as?: FileKind): Promise<SaveResult>
  // Absolute path of a saved image; null for a bad id or a missing file.
  pathOf(id: string): Promise<string | null>
  // The image copied into the agent's own folder (images/agents/<key>/), which only that agent (and the lead) may read
  // without asking; its absolute path there. null for a bad id or pane id, a missing image or a failed copy.
  // A PDF or text file goes to the agent's folder like a picture. An HTML page goes instead to <cwd>/.superpowers/design/<id>, where the preview opens it (null without a cwd or on a link).
  forAgent(id: string, paneId: string, cwd?: string | null): Promise<string | null>
  read(id: string): Promise<Buffer | null>
  // Deletes saved images older than maxAgeMs; returns how many went.
  sweep(maxAgeMs: number, now?: number): Promise<number>
}

// Owner's choice (2026-11-26): images go 30 days after upload.
export const IMAGE_MAX_AGE_MS = 30 * 24 * 60 * 60_000
const SWEEP_EVERY_MS = 24 * 60 * 60_000

// Sweeps now and about once a day; the timer never keeps the process alive.
export function scheduleImageSweep(images: ImageStore, maxAgeMs: number = IMAGE_MAX_AGE_MS): () => void {
  const run = (): void => void images.sweep(maxAgeMs).catch(() => undefined)
  run()
  const timer = setInterval(run, SWEEP_EVERY_MS)
  timer.unref()
  return () => clearInterval(timer)
}

// The folder under images/ that holds every agent's own copies.
export const AGENT_IMAGES_FOLDER = "agents"
const MAX_PANE_ID = 100
const AGENT_KEY = /^[0-9a-f]{2,200}$/

// The agent's folder name: its pane id in lower-case hex, so it can hold no separator, no "..", and no two agents
// differ only in case (a case-insensitive file system would merge them). null for an empty or overlong pane id.
export function agentImageKey(paneId: string): string | null {
  if (paneId === "" || paneId.length > MAX_PANE_ID) return null
  return Buffer.from(paneId, "utf8").toString("hex")
}

// <images>/agents/<key>; null when the pane id has no key.
export function agentImageFolder(imagesRoot: string, paneId: string): string | null {
  const key = agentImageKey(paneId)
  return key === null ? null : path.join(imagesRoot, AGENT_IMAGES_FOLDER, key)
}

// The folder a run may read without asking: the lead reads every attachment (it reads all of the owner's chats),
// any other agent only its own folder. null when the pane id has no key.
export function readableImagesFolder(imagesRoot: string, paneId: string, lead: boolean): string | null {
  return lead ? imagesRoot : agentImageFolder(imagesRoot, paneId)
}

// Only regular files named like our ids, directly in the folder; links and anything else stay.
async function sweepFolder(folder: string, maxAgeMs: number, now: number): Promise<number> {
  let entries: Dirent[]
  try {
    if (!(await lstat(folder)).isDirectory()) return 0
    entries = await readdir(folder, { withFileTypes: true })
  } catch {
    return 0
  }
  let removed = 0
  for (const entry of entries) {
    if (!entry.isFile() || !isImageId(entry.name)) continue
    const file = path.join(folder, entry.name)
    try {
      const info = await lstat(file)
      if (!info.isFile() || now - info.mtimeMs <= maxAgeMs) continue
      await unlink(file)
      removed++
    } catch {
      // Gone or locked; the next sweep tries again.
    }
  }
  return removed
}

// The bytes really are the kind asked for.
function fileMatches(bytes: Uint8Array, kind: FileKind): boolean {
  if (kind === "html") return looksLikeHtml(bytes)
  if (kind === "pdf") return looksLikePdf(bytes)
  return isTextKind(kind) && looksLikeText(bytes, kind)
}

// git: when given, a design folder made in a repo goes into that clone's .git/info/exclude.
export function createImageStore(dir: string, options: { git?: GitRunner } = {}): ImageStore {
  const root = path.resolve(dir)
  // Only a valid id reaches the file system, and it can only name a file directly in the folder.
  const fileOf = (id: string): string | null => {
    if (!isImageId(id)) return null
    const file = path.join(root, id)
    return path.dirname(file) === root ? file : null
  }
  const pathOf = async (id: string): Promise<string | null> => {
    const file = fileOf(id)
    if (file === null) return null
    try {
      return (await stat(file)).isFile() ? file : null
    } catch {
      return null
    }
  }
  return {
    async save(bytes, as) {
      if (bytes.length > MAX_ATTACHMENT_BYTES) return { ok: false, error: "too_large" }
      const kind = as === undefined ? sniffImage(bytes) : fileMatches(bytes, as) ? as : null
      if (kind === null) return { ok: false, error: "not_an_image" }
      await mkdir(root, { recursive: true })
      const id = `${randomBytes(16).toString("hex")}.${IMAGE_EXTENSIONS[kind]}`
      // "wx": never overwrite an existing file.
      await writeFile(path.join(root, id), bytes, { flag: "wx" })
      return { ok: true, id }
    },
    pathOf,
    async forAgent(id, paneId, cwd) {
      const source = await pathOf(id)
      const html = imageKindOf(id) === "html"
      if (html && (cwd === undefined || cwd === null || !path.isAbsolute(cwd))) return null
      const base = path.resolve(cwd ?? "")
      const design = path.join(base, ".superpowers", "design")
      const folder = html ? design : agentImageFolder(root, paneId)
      if (source === null || folder === null) return null
      const target = path.join(folder, id)
      try {
        // Only real folders: a link planted at agents/ or the agent's folder could send the copy elsewhere.
        // An HTML page's folders are made and checked one at a time, so nothing is created behind a link.
        const steps = html ? [path.join(base, ".superpowers"), design] : [path.join(root, AGENT_IMAGES_FOLDER), folder]
        if (!html) await mkdir(folder, { recursive: true })
        for (const step of steps) {
          if (html) await mkdir(step).catch((error: unknown) => {
            if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error
          })
          const info = await lstat(step)
          if (info.isSymbolicLink() || !info.isDirectory()) return null
        }
        if (html && options.git) await excludeLocally(base, ".superpowers", options.git)
        // Never overwrites: the same image sent twice to one agent keeps its first copy.
        await copyFile(source, target, constants.COPYFILE_EXCL)
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) return null
      }
      return target
    },
    // The flat folder (older images) and each agent's folder; nothing else is touched.
    async sweep(maxAgeMs, now = Date.now()) {
      let removed = await sweepFolder(root, maxAgeMs, now)
      const agents = path.join(root, AGENT_IMAGES_FOLDER)
      let folders: Dirent[] = []
      try {
        if ((await lstat(agents)).isDirectory()) folders = await readdir(agents, { withFileTypes: true })
      } catch {
        folders = []
      }
      for (const folder of folders) if (folder.isDirectory() && AGENT_KEY.test(folder.name)) removed += await sweepFolder(path.join(agents, folder.name), maxAgeMs, now)
      return removed
    },
    async read(id) {
      const file = await pathOf(id)
      if (file === null) return null
      try {
        return await readFile(file)
      } catch {
        return null
      }
    },
  }
}
