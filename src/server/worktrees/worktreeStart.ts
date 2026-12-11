// Whether Got6 makes an agent's worktree itself and starts the agent in it (so the worktree is its cwd and the repo's
// own .claude/settings.json and plugins load from there). Agent-neutral: it needs only what the adapter offers.
// False leaves the agent's own worktree flag to do it, from the main checkout.
export function makesWorktreeFirst(input: { hasSetup: boolean; branch: string | undefined; hasFolderRule: boolean }): boolean {
  return input.hasSetup && input.branch !== undefined && input.hasFolderRule
}
