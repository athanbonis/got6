import { UNIT_NAME, buildUnit, unitHasNoOpen, type UnitInput } from "./serviceUnit.js"

export type ServiceAction = "on" | "off" | "status"

export interface SystemctlResult {
  code: number | null
  out: string
}

export interface ServiceDeps {
  platform: NodeJS.Platform
  // Whether this Linux runs systemd (a /run/systemd/system folder).
  systemd: boolean
  unitPath: string
  unit: UnitInput
  // null when there is no file.
  readUnit(): Promise<string | null>
  writeUnit(text: string): Promise<void>
  // systemctl --user <args>; never throws.
  systemctl(args: readonly string[]): Promise<SystemctlResult>
}

export interface ServiceResult {
  lines: string[]
  code: number
}

const LINGER = "To start Got6 after a reboot without logging in, run once: loginctl enable-linger"

function fail(...lines: string[]): ServiceResult {
  return { lines, code: 1 }
}

// `got6 service on|off|status`. Linux with systemd only. Never removes the unit file, never runs loginctl.
export async function runService(action: ServiceAction, force: boolean, deps: ServiceDeps): Promise<ServiceResult> {
  if (deps.platform !== "linux" || !deps.systemd) {
    const where = deps.platform === "linux" ? "Linux without systemd" : deps.platform === "darwin" ? "macOS" : deps.platform === "win32" ? "Windows" : deps.platform
    return fail(`got6 service is not supported yet on ${where}.`)
  }
  if (action === "status") return status(deps)
  if (action === "off") return off(deps)
  return on(force, deps)
}

async function on(force: boolean, deps: ServiceDeps): Promise<ServiceResult> {
  const wanted = buildUnit(deps.unit)
  const existing = await deps.readUnit()
  const lines: string[] = []
  if (existing === null) {
    await deps.writeUnit(wanted)
    lines.push(`Wrote ${deps.unitPath}.`)
  } else if (existing === wanted) {
    lines.push(`${deps.unitPath} is already up to date.`)
  } else if (existing === buildUnit(deps.unit, true)) {
    // The unit an older Got6 wrote: same, but without --no-open, so every restart opened a browser tab.
    await deps.writeUnit(wanted)
    lines.push(`Updated ${deps.unitPath}: it now passes --no-open.`)
  } else if (force) {
    await deps.writeUnit(wanted)
    lines.push(`Replaced ${deps.unitPath}.`)
  } else {
    return fail(`${deps.unitPath} already exists and is different; nothing changed.`, "Run got6 service on --force to replace it.")
  }
  for (const args of [["daemon-reload"], ["enable", "--now", UNIT_NAME]]) {
    const result = await deps.systemctl(args)
    if (result.code !== 0) return fail(...lines, `systemctl --user ${args.join(" ")} failed${result.out === "" ? "" : `: ${result.out}`}`)
  }
  return { lines: [...lines, `Got6 is enabled and started (${UNIT_NAME}).`, LINGER], code: 0 }
}

async function off(deps: ServiceDeps): Promise<ServiceResult> {
  const result = await deps.systemctl(["disable", "--now", UNIT_NAME])
  if (result.code !== 0) return fail(`systemctl --user disable --now ${UNIT_NAME} failed${result.out === "" ? "" : `: ${result.out}`}`)
  return { lines: [`Got6 is disabled and stopped (${UNIT_NAME}).`, `The unit file ${deps.unitPath} is kept; got6 service on enables it again.`], code: 0 }
}

async function status(deps: ServiceDeps): Promise<ServiceResult> {
  const text = await deps.readUnit()
  const file = text !== null
  const enabled = (await deps.systemctl(["is-enabled", UNIT_NAME])).out.trim() || "unknown"
  const active = (await deps.systemctl(["is-active", UNIT_NAME])).out.trim() || "unknown"
  const lines = [`Unit file: ${file ? deps.unitPath : "none"}`, `Enabled: ${enabled}`, `Active: ${active}`]
  if (text !== null && !unitHasNoOpen(text)) {
    const fix = text === buildUnit(deps.unit, true) ? "got6 service on" : "got6 service on --force"
    lines.push(`The unit does not pass --no-open, so each restart opens a browser tab. Run ${fix} to fix it.`)
  }
  return { lines, code: 0 }
}
