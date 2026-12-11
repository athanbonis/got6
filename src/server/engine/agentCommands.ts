import { open, readdir, realpath, stat } from "node:fs/promises"
import path from "node:path"
import type { AgentCommand } from "../../shared/agentCommand.js"

// Frontmatter sits at the top; nothing past this is read.
export const MAX_HEAD_BYTES = 16 * 1024
const MAX_DESCRIPTION = 200
const MAX_HINT = 60

export interface Frontmatter {
  fields: Record<string, string>
  body: string
}

function unquote(value: string): string {
  const quote = value[0]
  if ((quote === '"' || quote === "'") && value.length >= 2 && value.endsWith(quote)) return value.slice(1, -1)
  return value
}

// A small YAML subset: "key: value" lines, quoted values, and indented continuation lines.
export function parseFrontmatter(text: string): Frontmatter {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/)
  if (lines[0]?.trim() !== "---") return { fields: {}, body: text }
  const fields: Record<string, string> = {}
  let key: string | null = null
  for (let index = 1; index < lines.length; index++) {
    const line = lines[index]
    if (line.trim() === "---") return { fields, body: lines.slice(index + 1).join("\n") }
    const match = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line)
    if (match) {
      key = match[1]
      const value = match[2].trim()
      fields[key] = /^[|>][+-]?$/.test(value) ? "" : unquote(value)
    } else if (key !== null && /^\s+\S/.test(line)) {
      fields[key] = `${fields[key]} ${line.trim()}`.trim()
    }
  }
  // Never closed: not frontmatter we can trust.
  return { fields: {}, body: "" }
}

// One plain line, no control characters, cut to fit.
export function cleanText(value: string, max = MAX_DESCRIPTION): string {
  const flat = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

export function cleanHint(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const hint = cleanText(value, MAX_HINT)
  return hint === "" ? undefined : hint
}

// The first line of text after the frontmatter, for files without a description.
export function firstLine(body: string): string {
  const line = body.split(/\r?\n/).find((candidate) => candidate.trim() !== "") ?? ""
  return cleanText(line.replace(/^#+\s*/, ""))
}

// Earlier groups win a name clash.
export function mergeCommands(groups: readonly (readonly AgentCommand[])[]): AgentCommand[] {
  const seen = new Set<string>()
  const merged: AgentCommand[] = []
  for (const group of groups) {
    for (const command of group) {
      const key = command.name.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      merged.push(command)
    }
  }
  return merged
}

export function isWithin(root: string, target: string): boolean {
  const relative = path.relative(root, target)
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
}

export async function realOrNull(target: string): Promise<string | null> {
  try {
    return await realpath(target)
  } catch {
    return null
  }
}

export async function readHead(file: string, maxBytes = MAX_HEAD_BYTES): Promise<string | null> {
  let handle
  try {
    handle = await open(file, "r")
    const buffer = Buffer.alloc(maxBytes)
    const { bytesRead } = await handle.read(buffer, 0, maxBytes, 0)
    return buffer.subarray(0, bytesRead).toString("utf8")
  } catch {
    return null
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

export interface WalkOptions {
  // Folders below the root to look into; 0 means the root only.
  depth: number
  limit: number
  // Whether a file (by its name) is wanted.
  wanted: (name: string) => boolean
}

// Real paths of wanted files under root; links that lead outside root are skipped.
export async function findFiles(root: string, options: WalkOptions): Promise<string[]> {
  const realRoot = await realOrNull(root)
  if (realRoot === null) return []
  const found: string[] = []
  const visit = async (dir: string, depth: number): Promise<void> => {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (found.length >= options.limit) return
      if (entry.name.startsWith(".")) continue
      const real = await realOrNull(path.join(dir, entry.name))
      if (real === null || !isWithin(realRoot, real)) continue
      const isDir = entry.isDirectory() || (entry.isSymbolicLink() && (await isDirectory(real)))
      if (isDir) {
        if (depth < options.depth) await visit(real, depth + 1)
      } else if (options.wanted(entry.name)) {
        found.push(real)
      }
    }
  }
  await visit(realRoot, 0)
  return found
}

async function isDirectory(target: string): Promise<boolean> {
  try {
    return (await stat(target)).isDirectory()
  } catch {
    return false
  }
}

export interface TimedCache<T> {
  get(key: string, load: () => Promise<T>): Promise<T>
}

const MAX_CACHED = 64

// Keeps each result for ttlMs; a failed load is not kept.
export function createTimedCache<T>(ttlMs: number, now: () => number = Date.now): TimedCache<T> {
  const entries = new Map<string, { at: number; value: Promise<T> }>()
  return {
    get(key, load) {
      const hit = entries.get(key)
      if (hit && now() - hit.at < ttlMs) return hit.value
      entries.delete(key)
      const value = load()
      entries.set(key, { at: now(), value })
      value.catch(() => entries.delete(key))
      while (entries.size > MAX_CACHED) {
        const oldest = entries.keys().next().value
        if (oldest === undefined) break
        entries.delete(oldest)
      }
      return value
    },
  }
}
