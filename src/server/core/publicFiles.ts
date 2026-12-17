import type { FastifyInstance } from "fastify"
import { isKitRoute } from "../kit/kitAssets.js"

// What the browser needs to offer "Install", and the tab icons. It fetches these without the cookie, and they hold nothing private.
export const PUBLIC_FILES: ReadonlySet<string> = new Set(["manifest.webmanifest", "apple-touch-icon.png", "icon-192.png", "icon-512.png", "favicon.svg", "favicon-unread.svg"])

const PUBLIC_ROUTES: ReadonlySet<string> = new Set([...PUBLIC_FILES].map((file) => `/${file}`))

// Decide on the matched route, like the session check does.
export function isPublicRoute(route: string | undefined, method: string): boolean {
  return route !== undefined && (PUBLIC_ROUTES.has(route) || isKitRoute(route)) && (method === "GET" || method === "HEAD")
}

// Exact routes win over the static wildcard, so only these files skip the cookie. Routes match on the path, so
// "?v=3" still finds them. no-cache: the browser asks again each time, so a changed icon shows without a hard reload.
export function registerPublicFiles(app: FastifyInstance): void {
  for (const file of PUBLIC_FILES) app.get(`/${file}`, (_request, reply) => reply.header("cache-control", "no-cache").sendFile(file, { cacheControl: false }))
}
