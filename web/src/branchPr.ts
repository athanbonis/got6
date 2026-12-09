import { isPrUrl } from "../../src/shared/prUrl.js"
import type { Agent } from "../../src/shared/types.js"

export interface PrLink {
  label: string
  url: string
  title: string
}

// pr: a link, "none" when GitHub has no open PR, null when not known.
export interface BranchPrView {
  branch: string
  pr: PrLink | "none" | null
}

export function branchPrView(agent: Pick<Agent, "gone" | "folder" | "pr">): BranchPrView | null {
  const branch = agent.folder?.branch
  if (agent.gone || !branch) return null
  const { pr } = agent
  if (pr === null) return { branch, pr: "none" }
  // Never a link the server did not build.
  if (pr === undefined || !isPrUrl(pr.url)) return { branch, pr: null }
  return { branch, pr: { label: `PR #${pr.number}${pr.isDraft ? " (draft)" : ""}`, url: pr.url, title: pr.title } }
}

export function branchPrText(view: BranchPrView): string {
  if (view.pr === null) return view.branch
  return `${view.branch} · ${view.pr === "none" ? "no PR yet" : view.pr.label}`
}

// One hint for the whole list, only when some member is on a branch.
export function showSignInHint(needsSignIn: boolean | undefined, members: Pick<Agent, "gone" | "folder" | "pr">[]): boolean {
  return needsSignIn === true && members.some((agent) => branchPrView(agent) !== null)
}
