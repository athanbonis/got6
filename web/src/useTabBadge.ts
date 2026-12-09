import { useEffect } from "react"
import { tabBadge } from "./tabBadge.js"

export function useTabBadge(leadDot: boolean): void {
  useEffect(() => {
    const badge = tabBadge(leadDot)
    document.title = badge.title
    const icon = document.querySelector('link[rel="icon"]')
    if (icon instanceof HTMLLinkElement) icon.href = badge.icon
    return () => {
      document.title = tabBadge(false).title
      if (icon instanceof HTMLLinkElement) icon.href = tabBadge(false).icon
    }
  }, [leadDot])
}
