import type { Space } from "../../src/shared/types.js"
import { spaceRepo } from "./progressView.js"

type RepoFacts = Pick<Space, "folderSpace" | "leadDesk" | "github" | "attachedRepos" | "extraRepos" | "cloning" | "plan" | "links" | "autoLinks">

// Whether a space has a repo, so PR and repo UI is worth showing. Only a plain-folder space with nothing
// attached, cloning, planned or linked has none; a repo space and the Lead desk always count. Unknown space: yes.
export function spaceHasRepo(space: RepoFacts | undefined): boolean {
  if (space === undefined) return true
  if (space.folderSpace !== true || space.leadDesk === true) return true
  if (space.github !== undefined) return true
  if ((space.attachedRepos?.length ?? 0) > 0 || (space.extraRepos?.length ?? 0) > 0 || (space.cloning?.length ?? 0) > 0) return true
  return spaceRepo({ plan: space.plan, attachedRepos: space.attachedRepos, links: space.links, autoLinks: space.autoLinks }) !== null
}
