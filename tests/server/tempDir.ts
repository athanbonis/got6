import { mkdtemp, realpath, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

// A new temp folder under its real, long path. On Windows TEMP can be an 8.3
// short path (C:\Users\AB~1\...) while git and realpath give the long one.
export async function makeTempDir(prefix: string): Promise<string> {
  return realpath(await mkdtemp(path.join(os.tmpdir(), prefix)))
}

// Removes a test's temp folder. First waits for what may still write into it (store `settled()` promises, child exits),
// then retries briefly: on Windows a folder stays busy for a moment after its last process or write ends.
export async function removeTempDir(dir: string, waitFor: readonly Promise<unknown>[] = []): Promise<void> {
  await Promise.allSettled(waitFor)
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
