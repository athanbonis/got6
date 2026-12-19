import { mkdir } from "node:fs/promises"
import path from "node:path"
import { readOptional, writeAtomically } from "../core/folders.js"

// One notebook per agent: notebooks/<agent id>.md in the data folder. Deleting the folder returns Got6 to how it was.
export interface Notebooks {
  // null when the agent has none yet.
  read(agentId: string): Promise<string | null>
  write(agentId: string, text: string): Promise<void>
  // The file's path when the agent has a notebook there, else null; absent for a store that has no files.
  where?(agentId: string): Promise<string | null>
}

// Got6's own ids are file-safe; any other id is encoded, so it never leaves the folder.
export function notebookFileName(agentId: string): string {
  const safe = /^[A-Za-z0-9_-]+$/.test(agentId) ? agentId : encodeURIComponent(agentId).replace(/\./g, "%2E").replace(/\*/g, "%2A")
  return `${safe}.md`
}

export function diskNotebooks(dir: string): Notebooks {
  const folder = path.join(dir, "notebooks")
  const file = (agentId: string): string => path.join(folder, notebookFileName(agentId))
  return {
    read: (agentId) => readOptional(file(agentId)),
    where: async (agentId) => ((await readOptional(file(agentId))) === null ? null : file(agentId)),
    async write(agentId, text) {
      await mkdir(folder, { recursive: true })
      await writeAtomically(file(agentId), text)
    },
  }
}

export function memoryNotebooks(): Notebooks & { files: Map<string, string> } {
  const files = new Map<string, string>()
  return {
    files,
    read: async (agentId) => files.get(agentId) ?? null,
    write: async (agentId, text) => {
      files.set(agentId, text)
    },
  }
}
