import { linkInfo } from "../../src/shared/linkKinds.js"

// Which brand mark a link gets. Only the parsed host counts, so "github.com.evil.example" is nothing.
// A Jira or Linear ticket gets a ticket mark.
export type LinkBrand = "github" | "slack" | "ticket"

const BRAND_DOMAINS: ReadonlyArray<{ domain: string; brand: LinkBrand }> = [
  { domain: "github.com", brand: "github" },
  { domain: "slack.com", brand: "slack" },
]

function hostIs(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`)
}

export function linkKind(url: string): LinkBrand | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  const protocol = parsed.protocol.toLowerCase()
  if (protocol === "slack:") return "slack"
  if (protocol !== "http:" && protocol !== "https:") return null
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "")
  const brand = BRAND_DOMAINS.find((entry) => hostIs(host, entry.domain))?.brand
  if (brand !== undefined) return brand
  const kind = linkInfo(url)?.kind
  return kind === "jira" || kind === "linear" ? "ticket" : null
}
