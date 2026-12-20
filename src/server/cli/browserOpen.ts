// Whether a start may open a browser tab. Pure: the caller passes the platform and environment.
// A background start (systemd sets INVOCATION_ID) or a Linux with no graphical session never opens one;
// the one-time sign-in link is still printed to the log.
export function mayOpenBrowser(wanted: boolean, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): boolean {
  if (!wanted) return false
  if (has(env.INVOCATION_ID)) return false
  if (platform === "linux" && !has(env.DISPLAY) && !has(env.WAYLAND_DISPLAY)) return false
  return true
}

function has(value: string | undefined): boolean {
  return value !== undefined && value !== ""
}
