export interface FreshFolderDeps {
  // The agent kind's worktree folder in a repo's main checkout; absent when it makes none.
  folderFor?: (repoTop: string, name: string) => string
  mainCheckout: (folder: string) => Promise<string | null>
  isDirectory: (folder: string) => Promise<boolean>
}

// The fields of the agent's worktree record (worktrees/worktreeRecords.ts) used here.
export type FreshRecord = { repo: string; name: string; deferred?: unknown; enteredAt?: number }

// Where a fresh session starts: the agent's own worktree when it has one on disk, else null (its usual folder).
// An agent that starts in the main checkout has one only once it went in.
export async function freshFolder(record: FreshRecord | null, deps: FreshFolderDeps): Promise<string | null> {
  if (record === null || deps.folderFor === undefined) return null
  if (record.deferred !== undefined && record.enteredAt === undefined) return null
  const top = await deps.mainCheckout(record.repo).catch(() => null)
  if (top === null) return null
  const folder = deps.folderFor(top, record.name)
  return (await deps.isDirectory(folder).catch(() => false)) ? folder : null
}

export function freshNoteText(name: string): string {
  return `${name} starts a new conversation from its next message.`
}
