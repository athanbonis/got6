import { open } from "node:fs/promises"
import path from "node:path"
import { readEnv } from "../env.js"

// A log file to read for bug reports: only the one named in GOT6_LOG_FILE. A terminal run has none by default.

const TAIL_BYTES = 64 * 1024

// GOT6_LOG_FILE when set, else null.
export function logFilePath(env: NodeJS.ProcessEnv): string | null {
  return readEnv(env, "GOT6_LOG_FILE")?.trim() || null
}

// The end of a file as text; "" when it is not there.
export async function readFileEnd(file: string, bytes: number = TAIL_BYTES): Promise<string> {
  try {
    const handle = await open(file, "r")
    try {
      const { size } = await handle.stat()
      const start = Math.max(0, size - bytes)
      const buffer = Buffer.alloc(size - start)
      await handle.read(buffer, 0, buffer.length, start)
      return buffer.toString("utf8")
    } finally {
      await handle.close()
    }
  } catch {
    return ""
  }
}
