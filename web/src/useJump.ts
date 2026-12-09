import { useCallback, useEffect, useState } from "react"

export type Jump = { spaceId: string; messageId: string; n: number }
type Target = { spaceId: string; messageId: string }

// A message the open channel scrolls to and marks; an opened Activity item asks for one too.
export function useJump(target: Target | null): { jump: Jump | null; jumpTo: (target: Target) => void; jumped: () => void } {
  const [jump, setJump] = useState<Jump | null>(null)
  const jumpTo = useCallback((next: Target) => setJump((last) => ({ spaceId: next.spaceId, messageId: next.messageId, n: (last?.n ?? 0) + 1 })), [])
  const jumped = useCallback(() => setJump(null), [])
  const key = target === null ? null : `${target.spaceId}/${target.messageId}`
  // Keyed on the ids, not the object, which is new on every render.
  useEffect(() => {
    if (target !== null) jumpTo(target)
  }, [key])
  return { jump, jumpTo, jumped }
}
