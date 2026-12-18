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

// A systemd word: double quotes, with the characters systemd itself expands doubled or escaped.
export function unitQuote(text: string): string {
  return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%").replace(/\$/g, "$$$$")}"`
}

export function buildUnit(input: UnitInput): string {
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
    `ExecStart=${unitQuote(input.node)} ${unitQuote(input.bin)}`,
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
