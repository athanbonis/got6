import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs"
import path from "node:path"

// What a Codex turn may write besides the agent's own folder, so a normal commit works with no card.
// In a workspace-write sandbox every `.git` is read-only, so git cannot commit in a worktree. The sandbox can open only
// whole folders (a single file is refused), so each Codex agent gets its own branch folder, refs/heads/got6/<agent>/, and
// these are the only git folders opened (checked with `codex sandbox`, 0.179.0):
//   - the agent's own `.git/worktrees/<name>` (index, HEAD),
//   - `.git/objects`,
//   - `.git/refs/heads/got6/<agent>` and `.git/logs/refs/heads/got6/<agent>` (its branches and their reflogs).
// Nothing else in `refs` or `logs`: not `refs/heads`, not `main`, not another agent's folder, not `packed-refs`; never
// `hooks` or `config`. A worktree whose branch is not under the agent's folder gets none of these: its commit needs an Allow.

// Where the folder keeps worktrees Got6 makes in a repo's main checkout (adapters.ts uses it too).
export function codexWorktreeFolder(repoTop: string, name: string): string {
  return path.join(repoTop, ".claude", "worktrees", name)
}

const BRANCH_ROOT = "got6"

// The agent's name as one ref path segment: letters, digits, dash and underscore. A name that had to change gets a short
// hash, so two names never share a folder ("a.b" and "a-b").
export function codexRefSegment(name: string): string {
  const clean = name.replace(/[^A-Za-z0-9_-]/g, "-").replace(/^-+/, "")
  if (clean === name && clean !== "") return clean
  return `${clean || "agent"}-${createHash("sha1").update(name).digest("hex").slice(0, 8)}`
}

// "got6/<agent>/": every branch a Codex agent makes starts with it.
export function codexBranchPrefix(name: string): string {
  return `${BRANCH_ROOT}/${codexRefSegment(name)}/`
}

// The branch of an agent's worktree in a repo space.
export function codexBranch(name: string): string {
  return `${codexBranchPrefix(name)}worktree`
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

// True when that worktree's HEAD is on a branch under the agent's own folder.
function ownsBranch(gitdir: string, name: string): boolean {
  const head = read(path.join(gitdir, "HEAD"))
  const match = head === null ? null : /^ref:\s*refs\/heads\/(.+)$/m.exec(head)
  return match?.[1] !== undefined && match[1].trim().startsWith(codexBranchPrefix(name))
}

function branchFolders(common: string, name: string): { refs: string; logs: string } {
  const segment = path.join(BRANCH_ROOT, codexRefSegment(name))
  return { refs: path.join(common, "refs", "heads", segment), logs: path.join(common, "logs", "refs", "heads", segment) }
}

function gitRoots(common: string, name: string): string[] {
  const folders = branchFolders(common, name)
  return [path.join(common, "objects"), folders.refs, folders.logs]
}

// Got6 makes the agent's two branch folders before a turn: git cannot make them from inside the sandbox (that needs write on
// refs/heads), and it removes them when the agent's last branch there goes. Only for a worktree already on the agent's branch.
export function prepareCodexRefs(cwd: string, name: string | undefined): void {
  if (name === undefined) return
  const git = worktreeGit(cwd)
  if (git === null || !ownsBranch(git.own, name)) return
  const folders = branchFolders(git.common, name)
  try {
    mkdirSync(folders.refs, { recursive: true })
    mkdirSync(folders.logs, { recursive: true })
  } catch {
    // The commit then asks for an Allow, as before.
  }
}

// cwd: where the agent starts. dirs: its extra folders: a worktree in another repo, or, in a plain space folder, a repo's main
// checkout (never written itself: only the agent's own worktrees in it, found again each turn, and the folder it will get
// when it is named like the agent, which a worktree made during the turn needs for its first commit).
// name: the agent's name; without it no git folder is opened.
export function codexWritableRoots(cwd: string, dirs: readonly string[] = [], name?: string): string[] {
  if (name === undefined) return []
  const roots: string[] = []
  const own = worktreeGit(cwd)
  if (own !== null && ownsBranch(own.own, name)) roots.push(own.own, ...gitRoots(own.common, name))
  for (const dir of dirs) {
    const git = kindOf(path.join(dir, ".git"))
    if (git === "file") {
      const found = worktreeGit(dir)
      if (found !== null && ownsBranch(found.own, name)) roots.push(real(dir), found.own, ...gitRoots(found.common, name))
    } else if (git === "dir") {
      const top = real(dir)
      const common = real(path.join(dir, ".git"))
      const folder = path.join(top, ".claude", "worktrees")
      for (const entry of safeList(folder)) {
        const tree = path.join(folder, entry)
        const found = worktreeGit(tree)
        if (found !== null && found.common === common && ownsBranch(found.own, name)) {
          roots.push(tree, found.own)
        }
      }
      // The worktree the agent is about to make: Got6 names its folder and git folder after the agent.
      const next = path.join(folder, name)
      if (kindOf(next) === null && kindOf(path.join(common, "worktrees", name)) === null) roots.push(next, path.join(common, "worktrees", name))
      roots.push(...gitRoots(common, name))
    }
  }
  return [...new Set(roots)]
}

function safeList(folder: string): string[] {
  try {
    return readdirSync(folder)
  } catch {
    return []
  }
}
