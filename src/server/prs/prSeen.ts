// What a caller last saw of each PR's comments and reviews: a time (ms), so a comment is told once. In memory; after a
// restart pr_brief shows what is there again and wait_for counts from its start. Agent-neutral.

export interface SeenBook {
  get(owner: string, repo: string, number: number): number | undefined
  // Only forward.
  set(owner: string, repo: string, number: number, at: number): void
}

const MAX_KEPT = 500

export function createSeenBook(): SeenBook {
  const marks = new Map<string, number>()
  const key = (owner: string, repo: string, number: number): string => `${owner}\n${repo}#${number}`
  return {
    get: (owner, repo, number) => marks.get(key(owner, repo, number)),
    set: (owner, repo, number, at) => {
      const k = key(owner, repo, number)
      const was = marks.get(k) ?? 0
      marks.delete(k)
      marks.set(k, Math.max(was, at))
      // Oldest out.
      if (marks.size > MAX_KEPT) marks.delete(marks.keys().next().value as string)
    },
  }
}
