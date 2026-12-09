import { useCallback, useEffect, useState } from "react"

const NOTICE_MS = 15_000

type Notice = { spaceId: string; text: string; n: number }

// A quiet line under the feed for agent switches and standups; it is not a chat message and is not stored.
export function useAgentNotice() {
  const [notice, setNotice] = useState<Notice | null>(null)
  useEffect(() => {
    if (notice === null) return
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS)
    return () => window.clearTimeout(timer)
  }, [notice])
  const show = useCallback((spaceId: string, text: string) => setNotice((current) => ({ spaceId, text, n: (current?.n ?? 0) + 1 })), [])
  const textFor = (spaceId: string): string | null => (notice?.spaceId === spaceId ? notice.text : null)
  return { show, textFor }
}

export function AgentNotice({ text }: { text: string | null }) {
  return (
    <div className="muted small agent-notice" role="status">
      {text}
    </div>
  )
}
