import { BRANCH_TYPES } from "../../../shared/branchName.js"
import { WORKTREE_MCP_TOOL } from "../toolNames.js"

// In a plain space folder Codex asks Got6's `worktree` tool (on the got6 MCP server) for its own worktree in a repo; Got6
// makes it, and the sandbox lets Codex write there and nowhere else in that repo.
export function codexWorktreeToolText(): string {
  return `Before your first edit in a repo, call the ${WORKTREE_MCP_TOOL} tool of the got6 server with repo (its name), type (${BRANCH_TYPES.join(", ")}) and shortName (lowercase words with dashes; a ticket key like ABC-123 may go first). It answers with your worktree folder in that repo; make every change to that repo there, and commit there. Your sandbox lets you write only in your worktrees, not in a repo's main checkout.`
}

export function codexAskWorktreeText(repo: string): string {
  return `That is the main checkout of ${repo}. First call the ${WORKTREE_MCP_TOOL} tool of the got6 server with repo "${repo}", a type and a shortName, then make the change in the folder it gives you.`
}
