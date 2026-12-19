import type { ProofCi, ProofFiles, ProofSources } from "../../src/shared/proofFacts.js"

// The lines of a proof card's real facts: "6 files · +49/−43" and "✓ CI 6 passed · 5 skipped". A fact that isn't known has no part.

export type ProofPart = { text: string; tone: "ok" | "bad" | "plain" }

export function filesText(files: ProofFiles): string {
  return `${files.count} ${files.count === 1 ? "file" : "files"} · +${files.additions}/−${files.deletions}`
}

// Failed first, then running, passed, skipped; the leading part carries the mark and the "CI".
export function ciParts(ci: ProofCi): ProofPart[] {
  const words: { n: number; word: string }[] = [
    { n: ci.failed, word: "failed" },
    { n: ci.running, word: "running" },
    { n: ci.passed, word: "passed" },
    { n: ci.skipped, word: "skipped" },
  ]
  const found = words.filter((one) => one.n > 0)
  if (found.length === 0) return []
  const bad = ci.failed > 0
  const good = !bad && ci.running === 0
  return found.map((one, at) => ({ text: at === 0 ? `${bad ? "✗" : good ? "✓" : ""} CI ${one.n} ${one.word}`.trim() : `${one.n} ${one.word}`, tone: at === 0 ? (bad ? "bad" : good ? "ok" : "plain") : "plain" }))
}

export function proofParts(sources: Pick<ProofSources, "files" | "ci"> | null): ProofPart[] {
  if (sources === null) return []
  return [...(sources.files === undefined ? [] : [{ text: filesText(sources.files), tone: "plain" as const }]), ...(sources.ci === undefined ? [] : ciParts(sources.ci))]
}
