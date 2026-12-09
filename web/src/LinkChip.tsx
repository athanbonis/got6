import type { ReactNode } from "react"
import { BrandIcon } from "./BrandIcon.js"
import { linkKind } from "./linkBrand.js"
import { safeHref } from "./linkify.js"
import { compactLabel, shortLink } from "./shortLink.js"

// A link as a small inline chip; the full URL is the title. Without its own label it gets a short one.
// host is shown for a labelled link with no brand mark, so the label cannot hide where it goes.
export function LinkChip({ url, children, host }: { url: string; children?: ReactNode; host?: string }) {
  const href = safeHref(url)
  if (href === null) return <>{children ?? url}</>
  const kind = linkKind(href)
  const label = children ?? compactLabel(shortLink(href))
  return (
    <a className="link-chip" href={href} title={href} target="_blank" rel="noopener noreferrer">
      {kind !== null && <BrandIcon brand={kind} />}
      <span className="link-chip-label">{label}</span>
      {host !== undefined && kind === null && <span className="link-chip-host"> · {host}</span>}
      <span className="link-chip-arrow" aria-hidden="true">
        ↗
      </span>
    </a>
  )
}
