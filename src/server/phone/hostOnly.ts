// Actions that open something on the PC itself: a file manager, VS Code, a terminal window, a browser tab.
// A device request (decided by socket, see deviceListener) gets 403 { error: "host_only" } on these, whatever else it may reach.

export interface HostOnlyRoute {
  method: "GET" | "POST"
  route: string
}

export const HOST_ONLY_ROUTES: readonly HostOnlyRoute[] = [
  // Show in folder, Open in VS Code.
  { method: "POST", route: "/api/open-path" },
  { method: "GET", route: "/api/open-path/editor" },
  // An account's sign-in in a terminal window.
  { method: "POST", route: "/api/accounts/:kind/:id/sign-in" },
  // `got6 open`: a browser tab on the PC.
  { method: "POST", route: "/api/open-request" },
]

export function isHostOnly(method: string, route: string | undefined): boolean {
  if (route === undefined) return false
  const asked = method === "HEAD" ? "GET" : method
  return HOST_ONLY_ROUTES.some((rule) => rule.method === asked && rule.route === route)
}
