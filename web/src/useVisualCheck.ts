import { useEffect, useState } from "react"
import type { VisualView } from "../../src/shared/visualHold.js"
import { apiFetch } from "./apiFetch.js"
import { keepPolling, visualViewFrom, VISUAL_POLL_MS } from "./visualChip.js"

async function ask(path: string): Promise<VisualView | null> {
  const response = await apiFetch("/api/visual-check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path }) })
  return response.ok ? visualViewFrom(await response.json()) : null
}

// What the visual check says about a page; null until known or when it can't be read (then the link works as before).
export function useVisualCheck(path: string): VisualView | null {
  const [view, setView] = useState<VisualView | null>(null)
  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = (): void => {
      void ask(path)
        .catch(() => null)
        .then((answer) => {
          if (!live) return
          setView(answer)
          if (keepPolling(answer)) timer = setTimeout(load, VISUAL_POLL_MS)
        })
    }
    load()
    return () => {
      live = false
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [path])
  return view
}
