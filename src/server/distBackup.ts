import { cp, rename, rm } from "node:fs/promises"
import path from "node:path"
import type { DistBackup } from "./update.js"

// A copy of dist/ in dist-prev/ while an update builds, put back when the build fails. A copy, not a move:
// the running server still serves files from dist/.
export function diskDistBackup(root: string): DistBackup {
  const dist = path.join(root, "dist")
  const prev = path.join(root, "dist-prev")
  return {
    save: async () => {
      await rm(prev, { recursive: true, force: true })
      await cp(dist, prev, { recursive: true, errorOnExist: false, force: true }).catch((error: unknown) => {
        // No build yet: nothing to keep.
        if (!(typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT")) throw error
      })
    },
    restore: async () => {
      await rm(dist, { recursive: true, force: true })
      await rename(prev, dist)
    },
    drop: () => rm(prev, { recursive: true, force: true }),
  }
}
