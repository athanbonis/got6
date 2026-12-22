import { useState } from "react"
import type { Agent, Space } from "../../src/shared/types.js"
import { openLocalPath, vsCodeFound } from "./api.js"
import { extraWorktreeRows, reposBadge, skippedRepoRows, spaceRepoChips } from "./connectedRepos.js"
import { openPathErrorText, type OpenPathError } from "./localPaths.js"
import { HOST_ONLY_TIP, useOnHost } from "./onHost.js"
import { PathLink } from "./PathLink.js"

// The space's repos as chips; a click opens the folder in the editor when one is found, else in the file manager.
export function SpaceRepoChips({ space }: { space: Space }) {
  const [error, setError] = useState<OpenPathError | null>(null)
  const onHost = useOnHost()
  const chips = spaceRepoChips(space)
  // A repo space's own repo shows in its header already; a folder space has none, so one attached repo is worth a chip.
  if (chips.length < (space.folderSpace === true ? 1 : 2)) return null
  const open = async (path: string): Promise<void> => {
    setError(null)
    const result = await openLocalPath(path, (await vsCodeFound()) ? "code" : "files")
    if (!result.ok) setError(result.error)
  }
  return (
    <div className="space-about">
      <ul className="space-links" aria-label="Repos">
        {chips.map((chip) => (
          <li key={chip.path}>
            <button type="button" className="link-button" disabled={!onHost} title={`${chip.main ? `${chip.path} (this project's repo)` : chip.path}${onHost ? "" : `\n${HOST_ONLY_TIP}`}`} onClick={() => void open(chip.path)}>
              {chip.name}
            </button>
          </li>
        ))}
      </ul>
      {error !== null && (
        <span className="path-error muted small" role="status">
          {openPathErrorText(error)}
        </span>
      )}
    </div>
  )
}

export function ReposBadge({ agent }: { agent: Agent }) {
  const badge = reposBadge(agent)
  return badge === null ? null : (
    <span className="agent-tag muted small" title={badge.title}>
      {badge.text}
    </span>
  )
}

// Read-only: the agent's extra worktrees, and the repos it started without.
export function AgentRepos({ agent }: { agent: Agent }) {
  const rows = extraWorktreeRows(agent)
  const skipped = skippedRepoRows(agent)
  if (rows.length === 0 && skipped.length === 0) return null
  return (
    <div className="small">
      <p className="muted">Other repos:</p>
      <ul className="team-list">
        {rows.map((row) => (
          <li key={row.folder}>
            {row.name} · <PathLink path={row.folder} posix={row.folder.startsWith("/")} /> · <code className="rt-code">{row.branch}</code>
            {row.note !== null && <span className="muted"> ({row.note})</span>}
          </li>
        ))}
        {skipped.map((row) => (
          <li key={row.repo} className="muted" title={row.repo}>
            {row.name}: skipped, {row.reason}
          </li>
        ))}
      </ul>
    </div>
  )
}
