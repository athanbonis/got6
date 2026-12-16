export interface RequestOrigin {
  method: string
  host: string
  origin: string | undefined
  fetchSite: string | undefined
  fetchMode: string | undefined
  // The origin a same-origin request carries; default http://<host>. Behind HTTPS: https://<name>.
  expectedOrigin?: string
}

const SAFE_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD"])

// navigable: the page or a static file, which the owner may open directly (Sec-Fetch-Site: none).
export function isSameOrigin(request: RequestOrigin, navigable: boolean): boolean {
  const safe = SAFE_METHODS.has(request.method)
  const { origin, fetchSite } = request
  const openedDirectly = fetchSite === "none" && navigable && safe && request.fetchMode === "navigate"
  if (fetchSite !== undefined && fetchSite !== "same-origin" && !openedDirectly) return false
  if (origin !== undefined && origin !== (request.expectedOrigin ?? `http://${request.host}`)) return false
  // A browser always sends one of the two on a state-changing request.
  return safe || origin !== undefined || fetchSite !== undefined
}
