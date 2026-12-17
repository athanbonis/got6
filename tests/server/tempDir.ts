import { mkdtempSync, realpathSync } from "node:fs"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

// Every folder made here is removed after its test file (tests/setupClaudeStub.ts), also when a test fails.
// A test may remove it sooner with removeTempDir; removing twice is fine.
const made = new Set<string>()

// A new temp folder, as mkdtemp names it.
export async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix))
  made.add(dir)
  return dir
}

// A new temp folder under its real, long path. On Windows TEMP can be an 8.3
// short path (C:\Users\AB~1\...) while git and realpath give the long one.
export async function makeTempDir(prefix: string): Promise<string> {
  return realpath(await tempDir(prefix))
}

export function makeTempDirSync(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix))
  made.add(dir)
  return realpathSync(dir)
}

// Removes a test's temp folder. First waits for what may still write into it (store `settled()` promises, child exits),
// then retries briefly: on Windows a folder stays busy for a moment after its last process or write ends.
export async function removeTempDir(dir: string, waitFor: readonly Promise<unknown>[] = []): Promise<void> {
  await Promise.allSettled(waitFor)
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

// Removes every folder this file made. Runs after the file's own hooks, so its stores and processes are closed.
export async function removeMadeTempDirs(): Promise<void> {
  const dirs = [...made]
  made.clear()
  await Promise.all(dirs.map((dir) => removeTempDir(dir)))
}
