import { checkPrRef, type PrFacts } from "../../shared/prWatch.js"
import type { GitRunner } from "../core/git.js"
import type { GitFacts, PrFactsSeen } from "./waitNote.js"

// Reads what the built handover note needs from git and GitHub: read-only calls, each failure left out. Agent-neutral.

export async function readGitFacts(git: GitRunner, cwd: string): Promise<GitFacts | null> {
  if (cwd === "") return null
  const run = (args: string[]): Promise<string | null> => git(cwd, args).then((result) => (result.code === 0 ? result.stdout.trimEnd() : null), () => null)
  const [branch, head, status, unpushed] = await Promise.all([run(["rev-parse", "--abbrev-ref", "HEAD"]), run(["log", "-1", "--format=%h %s"]), run(["status", "--short"]), run(["rev-list", "--count", "@{u}..HEAD"])])
  if (branch === null && head === null && status === null) return null
  const count = unpushed === null ? Number.NaN : Number(unpushed)
  return { branch: branch?.trim() || null, head: head?.trim() || null, uncommitted: (status ?? "").split("\n").filter((line) => line.trim() !== ""), unpushed: Number.isInteger(count) ? count : null }
}

// Each PR by its url; one that can't be read is kept with no facts, so the note still names it.
export async function readPrFacts(urls: readonly string[], read: (ref: { repo: string; number: number; inline: boolean }) => Promise<{ facts: PrFacts | null }>): Promise<PrFactsSeen[]> {
  return Promise.all(
    urls.map(async (url) => {
      const ref = checkPrRef(url, undefined)
      if (ref === null) return { url, facts: null }
      const seen = await read({ ...ref, inline: true }).catch(() => ({ facts: null }))
      return { url, facts: seen.facts }
    }),
  )
}
