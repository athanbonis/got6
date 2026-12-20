import { expect, test } from "vitest"
import { runService, type ServiceDeps } from "../../src/server/service/serviceCommand.js"
import { buildUnit, unitHasNoOpen, unitPath, unitQuote } from "../../src/server/service/serviceUnit.js"

const UNIT = { node: "/usr/bin/node", bin: "/opt/got6/dist/server/main.js", path: "/usr/bin:/bin", lang: "en_US.UTF-8" }

function fake(over: Partial<ServiceDeps> = {}, existing: string | null = null) {
  const calls: string[] = []
  let file = existing
  const deps: ServiceDeps = {
    platform: "linux",
    systemd: true,
    unitPath: "/home/a/.config/systemd/user/got6.service",
    unit: UNIT,
    readUnit: async () => file,
    writeUnit: async (text) => {
      calls.push("write")
      file = text
    },
    systemctl: async (args) => {
      calls.push(args.join(" "))
      return { code: 0, out: args[0] === "is-enabled" ? "enabled" : args[0] === "is-active" ? "active" : "" }
    },
    ...over,
  }
  return { deps, calls }
}

test("the unit has the service settings and quotes paths", () => {
  const text = buildUnit({ ...UNIT, node: "/my dir/node", path: "/a:/b%c" })
  for (const line of ["Type=simple", "WorkingDirectory=%h", "Restart=on-failure", "RestartSec=3", "KillMode=mixed", "TimeoutStopSec=20", "After=network-online.target", "WantedBy=default.target", 'Environment="PATH=/a:/b%%c"', 'Environment="LANG=en_US.UTF-8"']) expect(text).toContain(line)
  expect(text).toContain('ExecStart="/my dir/node" "/opt/got6/dist/server/main.js" --no-open')
  expect(unitQuote('a"b$c\\')).toBe('"a\\"b$$c\\\\"')
})

test("no LANG line without a LANG", () => {
  expect(buildUnit({ ...UNIT, lang: undefined })).not.toContain("LANG")
})

test("the unit path follows XDG_CONFIG_HOME", () => {
  const join = (...p: string[]) => p.join("/")
  expect(unitPath({ XDG_CONFIG_HOME: "/x/cfg" }, "/home/a", join)).toBe("/x/cfg/systemd/user/got6.service")
  expect(unitPath({}, "/home/a", join)).toBe("/home/a/.config/systemd/user/got6.service")
  expect(unitPath({ XDG_CONFIG_HOME: "rel" }, "/home/a", join)).toBe("/home/a/.config/systemd/user/got6.service")
})

test("on writes the unit, reloads, enables and mentions linger", async () => {
  const { deps, calls } = fake()
  const result = await runService("on", false, deps)
  expect(result.code).toBe(0)
  expect(calls).toEqual(["write", "daemon-reload", "enable --now got6.service"])
  expect(result.lines.join("\n")).toContain("loginctl enable-linger")
})

test("on with an identical unit only enables", async () => {
  const { deps, calls } = fake({}, buildUnit(UNIT))
  expect((await runService("on", false, deps)).code).toBe(0)
  expect(calls).not.toContain("write")
  expect(calls).toContain("enable --now got6.service")
})

test("on refuses a different unit without --force, and replaces it with it", async () => {
  const refused = fake({}, "[Service]\nother\n")
  const result = await runService("on", false, refused.deps)
  expect(result.code).toBe(1)
  expect(result.lines.join("\n")).toContain("--force")
  expect(refused.calls).toEqual([])
  const forced = fake({}, "[Service]\nother\n")
  expect((await runService("on", true, forced.deps)).code).toBe(0)
  expect(forced.calls[0]).toBe("write")
})

test("on stops at a failing systemctl step", async () => {
  const { deps, calls } = fake({ systemctl: async (args) => (calls2.push(args[0]!), { code: 1, out: "no bus" }) })
  const calls2: string[] = []
  const result = await runService("on", false, deps)
  expect(result.code).toBe(1)
  expect(calls2).toEqual(["daemon-reload"])
  expect(result.lines.join("\n")).toContain("no bus")
  expect(calls).toEqual(["write"])
})

test("off disables and stops, and keeps the file", async () => {
  const { deps, calls } = fake({}, buildUnit(UNIT))
  const result = await runService("off", false, deps)
  expect(calls).toEqual(["disable --now got6.service"])
  expect(result.code).toBe(0)
  expect(result.lines.join("\n")).toContain("is kept")
})

test("status shows file, enabled and active", async () => {
  const { deps } = fake({}, buildUnit(UNIT))
  const result = await runService("status", false, deps)
  expect(result).toEqual({ code: 0, lines: ["Unit file: /home/a/.config/systemd/user/got6.service", "Enabled: enabled", "Active: active"] })
  const none = await runService("status", false, fake().deps)
  expect(none.lines[0]).toBe("Unit file: none")
})

test("macOS, Windows and Linux without systemd are not supported and run nothing", async () => {
  for (const [platform, systemd, word] of [["darwin", false, "macOS"], ["win32", false, "Windows"], ["linux", false, "Linux without systemd"]] as const) {
    const { deps, calls } = fake({ platform, systemd })
    for (const action of ["on", "off", "status"] as const) {
      const result = await runService(action, false, deps)
      expect(result.code).toBe(1)
      expect(result.lines[0]).toBe(`got6 service is not supported yet on ${word}.`)
    }
    expect(calls).toEqual([])
  }
})

test("a service never opens a browser: the unit passes --no-open", () => {
  expect(unitHasNoOpen(buildUnit(UNIT))).toBe(true)
  expect(unitHasNoOpen(buildUnit(UNIT, true))).toBe(false)
  expect(unitHasNoOpen("[Service]\nExecStart=/usr/bin/node /x/main.js --no-open-ish\n")).toBe(false)
})

test("on upgrades the unit an older Got6 wrote without --force, adding --no-open", async () => {
  const { deps, calls } = fake({}, buildUnit(UNIT, true))
  const result = await runService("on", false, deps)
  expect(result.code).toBe(0)
  expect(calls).toEqual(["write", "daemon-reload", "enable --now got6.service"])
  expect(result.lines[0]).toContain("now passes --no-open")
  expect(await deps.readUnit()).toBe(buildUnit(UNIT))
})

test("status says how to add --no-open to a unit without it", async () => {
  const old = await runService("status", false, fake({}, buildUnit(UNIT, true)).deps)
  expect(old.lines[3]).toContain("Run got6 service on to fix it.")
  const custom = await runService("status", false, fake({}, "[Service]\nExecStart=/usr/bin/node /x/main.js\n").deps)
  expect(custom.lines[3]).toContain("got6 service on --force")
})
