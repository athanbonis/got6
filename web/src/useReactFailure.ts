import { useEffect, useState, type Dispatch, type SetStateAction } from "react"

const REACT_ERROR_MS = 8000

export type ReactFailure = { messageId: string; text: string }

// A failed reaction's message, cleared after a while or when the channel changes.
export function useReactFailure(currentSpaceId: string | null): [ReactFailure | null, Dispatch<SetStateAction<ReactFailure | null>>] {
  const [reactFailure, setReactFailure] = useState<ReactFailure | null>(null)
  useEffect(() => setReactFailure(null), [currentSpaceId])
  useEffect(() => {
    if (reactFailure === null) return
    const timer = window.setTimeout(() => setReactFailure(null), REACT_ERROR_MS)
    return () => window.clearTimeout(timer)
  }, [reactFailure])
  return [reactFailure, setReactFailure]
}
