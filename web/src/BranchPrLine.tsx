import type { BranchPrView } from "./branchPr.js"

export function BranchPrLine({ view, className }: { view: BranchPrView; className?: string }) {
  const { branch, pr } = view
  return (
    <span className={className} title={branch}>
      {branch}
      {pr === "none" && " · no PR yet"}
      {pr !== null && pr !== "none" && (
        <>
          {" · "}
          <a className="text-link" href={pr.url} title={pr.title} target="_blank" rel="noopener noreferrer">
            {pr.label}
          </a>
        </>
      )}
    </span>
  )
}
