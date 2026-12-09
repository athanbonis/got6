// The cookie carries the session after the first load, so the key need not stay in the address bar or history.
export function withoutKey(href: string): string | null {
  const url = new URL(href)
  if (!url.searchParams.has("key")) return null
  url.searchParams.delete("key")
  return `${url.pathname}${url.search}${url.hash}`
}
