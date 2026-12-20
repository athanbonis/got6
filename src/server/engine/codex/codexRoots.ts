import { readFileSync, realpathSync, statSync } from "node:fs"
import path from "node:path"

// Folders a Codex turn may write besides the agent's own folder, so a normal commit works with no card.
// In a workspace-write sandbox every `.git` is read-only, so git cannot commit in a worktree: its own git folder (index,
// HEAD) and the shared objects and refs sit outside the worktree. Only these are opened: the worktree's own git folder,
// and the repo's `objects`, `refs` and `logs`. Never `hooks` or `config`: a hook or an alias would run outside the sandbox.
// A commit can then move a branch of that repo, which any agent in a worktree can do anyway.

// Where the folder keeps worktrees Got6 makes in a repo's main checkout (adapters.ts uses it too).
export function codexWorktreeFolder(repoTop: string, name: string): string {
  return path.join(repoTop, ".claude", "worktrees", name)
}

function real(folder: string): string {
  try {
    return realpathSync(folder)
  } catch {
    return path.resolve(folder)
  }
}

function kindOf(folder: string): "file" | "dir" | null {
  try {
    const stat = statSync(folder)
    return stat.isDirectory() ? "dir" : stat.isFile() ? "file" : null
  } catch {
    return null
  }
}

function read(file: string): string | null {
  try {
    return readFileSync(file, "utf8")
  } catch {
    return null
  }
}

// The shared part of a repo's git folder: what every worktree of it writes on a commit.
function sharedRoots(common: string): string[] {
  return ["objects", "refs", "logs"].map((name) => path.join(common, name))
}

// A worktree's `.git` file: "gitdir: <repo>/.git/worktrees/<name>", and in that folder `commondir` names the shared one.
function worktreeGit(folder: string): { own: string; common: string } | null {
  const text = read(path.join(folder, ".git"))
  const match = text === null ? null : /^gitdir:\s*(.+)$/m.exec(text)
  if (match?.[1] === undefined) return null
  const own = real(path.resolve(folder, match[1].trim()))
  const rel = read(path.join(own, "commondir"))?.trim()
  const common = rel ? real(path.resolve(own, rel)) : path.dirname(path.dirname(own))
  return { own, common }
}

// folder: where the agent starts. dirs: its extra folders: a worktree in another repo (its own folder and git roots), or a
// repo's main checkout in a plain space folder (never written itself; only the worktrees Got6 makes there, and the git roots).
export function codexWritableRoots(cwd: string, dirs: readonly string[] = []): string[] {
  const roots: string[] = []
  const own = worktreeGit(cwd)
  if (own !== null) roots.push(own.own, ...sharedRoots(own.common))
  for (const dir of dirs) {
    const git = kindOf(path.join(dir, ".git"))
    if (git === "file") {
      const found = worktreeGit(dir)
      if (found !== null) roots.push(real(dir), found.own, ...sharedRoots(found.common))
    } else if (git === "dir") {
      const common = real(path.join(dir, ".git"))
      roots.push(path.join(real(dir), ".claude", "worktrees"), path.join(common, "worktrees"), ...sharedRoots(common))
    }
  }
  return [...new Set(roots)]
}
