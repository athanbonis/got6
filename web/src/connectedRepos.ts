import type { Agent, Space } from "../../src/shared/types.js"

// Labels for the repos a space and its agents work in. Display only; nothing here opens or changes anything.

export function repoName(folder: string): string {
  const trimmed = folder.replace(/[\\/]+$/, "")
  const last = trimmed.split(/[\\/]/).pop() ?? ""
  return last === "" || /^[A-Za-z]:$/.test(last) ? folder : last
}

export interface RepoChip {
  name: string
  path: string
  main: boolean
}

// A plain-folder space (Spaces as folders) shows its attached repos, all equal; any other its own repo first, then each extra.
export function spaceRepoChips(space: Pick<Space, "homeFolder" | "extraRepos" | "folderSpace" | "attachedRepos">): RepoChip[] {
  if (space.folderSpace === true) return (space.attachedRepos ?? []).map((repo) => ({ name: repo.name, path: repo.path, main: false }))
  const main = space.homeFolder === null ? [] : [{ name: repoName(space.homeFolder), path: space.homeFolder, main: true }]
  return [...main, ...(space.extraRepos ?? []).map((path) => ({ name: repoName(path), path, main: false }))]
}

// The header's muted line while the lead clones repos for the space; null when none.
export function cloningLine(space: Pick<Space, "cloning">): string | null {
  const repos = space.cloning ?? []
  return repos.length === 0 ? null : `Cloning ${repos.join(", ")}…`
}

export function reposBadge(agent: Pick<Agent, "extraWorktrees">): { text: string; title: string } | null {
  const extras = agent.extraWorktrees ?? []
  if (extras.length === 0) return null
  return {
    text: `+${extras.length} ${extras.length === 1 ? "repo" : "repos"}`,
    title: extras.map((extra) => `${repoName(extra.repo)}: ${extra.folder}`).join("\n"),
  }
}

export function extraWorktreeRows(agent: Pick<Agent, "extraWorktrees">): { name: string; folder: string; branch: string; note: string | null }[] {
  return (agent.extraWorktrees ?? []).map((extra) => ({ name: repoName(extra.repo), folder: extra.folder, branch: extra.branch, note: extra.reused ? "reused branch" : null }))
}

export function skippedRepoRows(agent: Pick<Agent, "skippedRepos">): { name: string; repo: string; reason: string }[] {
  return (agent.skippedRepos ?? []).map((entry) => ({ name: repoName(entry.repo), repo: entry.repo, reason: entry.reason }))
}
