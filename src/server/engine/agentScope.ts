// Each agent process in its own transient systemd scope, so systemd-oomd kills that scope and not all of got6.service.
// `systemd-run --scope` registers its own process in the new scope and then execs the command: same pid, same process
// group, same pipes. The kill paths in ownedProcess.ts (a signal to the group) work unchanged.

export interface ScopeEnv {
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  // Contents of /proc/self/cgroup, or null when it cannot be read.
  cgroup: string | null
  // Whether systemd-run is on PATH.
  hasSystemdRun: boolean
}

export const SCOPE_OFF_ENV = "GOT6_NO_SCOPES"

// True when Got6 runs under a systemd user manager: a service (or session) inside user@<uid>.service.
export function underUserSystemd(cgroup: string | null): boolean {
  return cgroup !== null && /\/user@\d+\.service\//.test(cgroup)
}

// The service Got6 runs in (the last part of its cgroup path, e.g. "got6.service"), or null.
// Each scope is bound to it, so stopping or killing the service stops the agents too: no orphans.
export function ownServiceUnit(cgroup: string | null): string | null {
  const line = (cgroup ?? "").split("\n").find((l) => l.startsWith("0::"))
  const last = line?.slice(3).split("/").pop() ?? ""
  return /^[\w.@:-]+\.service$/.test(last) && !/^user@\d+\.service$/.test(last) ? last : null
}

// Why not, or null when scopes should be tried.
export function scopeSkipReason(e: ScopeEnv): string | null {
  if (e.platform !== "linux") return "not Linux"
  if (e.env[SCOPE_OFF_ENV] === "1") return `${SCOPE_OFF_ENV}=1`
  if (e.env.INVOCATION_ID === undefined || e.env.INVOCATION_ID === "") return "not started by systemd"
  if (!underUserSystemd(e.cgroup)) return "not under a systemd user manager"
  if (!e.hasSystemdRun) return "systemd-run not found"
  return null
}

export function scopeUnitName(pid: number, count: number): string {
  return `got6-agent-${pid}-${count}`
}

export function scopeArgv(unit: string, command: string, args: readonly string[], bindTo: string | null = null): { command: string; args: string[] } {
  const bind = bindTo === null ? [] : [`--property=BindsTo=${bindTo}`]
  return { command: "systemd-run", args: ["--user", "--scope", "--quiet", "--collect", `--unit=${unit}`, ...bind, "--", command, ...args] }
}

export interface ScopeDeps extends ScopeEnv {
  // Runs a command to the end; true when it exited 0. Never throws.
  probe(command: string, args: readonly string[]): boolean
  log(message: string): void
  pid: number
}

export type Wrap = (command: string, args: readonly string[]) => { command: string; args: string[] }

// The wrapper for one Got6 process. Decides and probes once, on first use; falls back to the plain command, logging once.
export function createScopeWrap(deps: ScopeDeps): Wrap {
  let usable: boolean | undefined
  let count = 0
  const bindTo = ownServiceUnit(deps.cgroup)
  const check = (): boolean => {
    const skip = scopeSkipReason(deps)
    if (skip !== null) {
      if (skip !== "not Linux" && skip !== "not started by systemd") deps.log(`agents run without their own systemd scope: ${skip}`)
      return false
    }
    const probe = scopeArgv(`got6-probe-${deps.pid}`, "true", [], bindTo)
    if (!deps.probe(probe.command, probe.args)) {
      deps.log("agents run without their own systemd scope: systemd-run did not work here")
      return false
    }
    return true
  }
  return (command, args) => {
    usable ??= check()
    if (!usable) return { command, args: [...args] }
    count += 1
    return scopeArgv(scopeUnitName(deps.pid, count), command, args, bindTo)
  }
}
