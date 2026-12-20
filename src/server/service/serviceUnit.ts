// The systemd user unit for `got6 service on`. Pure: nothing here reads the machine.
export const UNIT_NAME = "got6.service"

export interface UnitInput {
  // The node binary and the got6 entry file, both absolute.
  node: string
  bin: string
  // PATH as it is when the unit is written, so the unit finds git, gh and the agents' own commands.
  path: string
  lang?: string
}

// A service never opens a browser tab; the sign-in link goes to the log.
export const NO_OPEN = "--no-open"

// A systemd word: double quotes, with the characters systemd itself expands doubled or escaped.
export function unitQuote(text: string): string {
  return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%").replace(/\$/g, "$$$$")}"`
}

// legacy: the unit older versions wrote, without --no-open; only used to recognise it for an upgrade.
export function buildUnit(input: UnitInput, legacy = false): string {
  const env = [`Environment=${unitQuote(`PATH=${input.path}`)}`]
  if (input.lang !== undefined && input.lang !== "") env.push(`Environment=${unitQuote(`LANG=${input.lang}`)}`)
  return [
    "[Unit]",
    "Description=Got6",
    "After=network-online.target",
    "",
    "[Service]",
    "Type=simple",
    "WorkingDirectory=%h",
    ...env,
    `ExecStart=${unitQuote(input.node)} ${unitQuote(input.bin)}${legacy ? "" : ` ${NO_OPEN}`}`,
    "Restart=on-failure",
    "RestartSec=3",
    "KillMode=mixed",
    "TimeoutStopSec=20",
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n")
}

// systemd user units live in $XDG_CONFIG_HOME/systemd/user, or ~/.config/systemd/user.
export function unitPath(env: NodeJS.ProcessEnv, home: string, join: (...parts: string[]) => string): string {
  const base = env.XDG_CONFIG_HOME !== undefined && env.XDG_CONFIG_HOME.startsWith("/") ? env.XDG_CONFIG_HOME : join(home, ".config")
  return join(base, "systemd", "user", UNIT_NAME)
}

// Whether a unit's ExecStart passes --no-open.
export function unitHasNoOpen(text: string): boolean {
  return text.split("\n").some((line) => line.startsWith("ExecStart=") && line.split(/\s+/).includes(NO_OPEN))
}
