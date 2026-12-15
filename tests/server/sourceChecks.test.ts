import { expect, test } from "vitest"
import { ORCA_NO_COMMAND, ORCA_NOT_READY, orcaAnswer } from "../../src/server/repos/importOrca.js"
import { installHelp, linuxFamilyFrom } from "../../src/server/settings/installCommands.js"
import { runCheck } from "../../src/server/settings/setupChecks.js"

// answers: the commands that work, as "tool args".
function setup(input: { found?: boolean; answers?: string[]; orca?: "ready" | "no-answer" | "no-command" | "missing"; shim?: boolean }) {
  const ran: string[] = []
  const deps = {
    find: async (name: string) => (input.found === false ? null : `/bin/${name}`),
    gh: async () => ({ code: 0, stdout: "", stderr: "", missing: false }),
    linux: "arch" as const,
    shimNotInstalled: async () => input.shim === true,
    sources: {
      read: async (program: string, args: readonly string[]) => {
        ran.push([program, ...args].join(" "))
        return (input.answers ?? []).includes([program, ...args].join(" ")) ? "" : null
      },
      orca: async () => input.orca ?? ("missing" as const),
    },
  }
  return { deps, ran }
}

test("herdr and tmux: running, installed but not running, and unable to run", async () => {
  const running = setup({ answers: ["tmux list-panes -a"] })
  expect(await runCheck("tmux", running.deps, "linux")).toMatchObject({ state: "ready", optional: true, text: "tmux is running." })
  expect(running.ran).toEqual(["tmux list-panes -a"])
  const idle = setup({ answers: ["herdr --version"] })
  expect(await runCheck("herdr", idle.deps, "linux")).toMatchObject({ state: "ready", text: "herdr is installed. It is not running now." })
  expect(idle.ran).toEqual(["herdr workspace list", "herdr --version"])
  expect(await runCheck("herdr", setup({}).deps, "linux")).toMatchObject({ state: "failed", ok: false, command: "herdr --version" })
})

test("a missing optional tool is not a failure, and nothing is run", async () => {
  const { deps, ran } = setup({ found: false })
  expect(await runCheck("tmux", deps, "linux")).toMatchObject({ state: "missing", optional: true, ok: true, command: "sudo pacman -S tmux" })
  expect(await runCheck("herdr", deps, "linux")).toMatchObject({ state: "missing", ok: true })
  expect(ran).toEqual([])
})

test("a mise shim with no tool behind it is never run", async () => {
  const { deps, ran } = setup({ shim: true })
  expect(await runCheck("herdr", deps, "linux")).toMatchObject({ state: "missing", command: "mise install" })
  expect(ran).toEqual([])
})

test("orca: ready, missing, and installed without an answer, with the import's own line", async () => {
  expect(await runCheck("orca", setup({ orca: "ready" }).deps, "linux")).toMatchObject({ state: "ready" })
  expect(await runCheck("orca", setup({}).deps, "linux")).toMatchObject({ state: "missing", ok: true, command: null, link: "https://orca.dev/docs/install" })
  expect(await runCheck("orca", setup({ orca: "no-answer" }).deps, "linux")).toMatchObject({ state: "no-answer", ok: false, text: ORCA_NOT_READY })
  expect(await runCheck("orca", setup({ orca: "no-command" }).deps, "darwin")).toMatchObject({ state: "no-answer", text: ORCA_NO_COMMAND })
  expect(await runCheck("orca", setup({ orca: "ready" }).deps, "win32")).toMatchObject({ state: "missing", command: null })
})

test("the orca check never runs a bare orca: the screen reader alone reads as missing", async () => {
  const ran: string[] = []
  const answer = await orcaAnswer(
    async (program) => {
      ran.push(program)
      return null
    },
    { platform: "linux", home: "/home/me", env: { PATH: "/usr/bin" }, realpath: async (file) => (file === "/usr/bin/orca" ? file : null), head: async () => "#!/usr/bin/python3", exists: async () => false },
  )
  expect(answer).toBe("missing")
  expect(ran).toEqual([])
})

test("install commands: the Linux family decides, and an unknown one gets only the link", () => {
  expect(linuxFamilyFrom('NAME="Arch"\nID=arch\n')).toBe("arch")
  expect(linuxFamilyFrom('ID=linuxmint\nID_LIKE="ubuntu debian"\n')).toBe("debian")
  expect(linuxFamilyFrom('ID="rocky"\nID_LIKE="rhel centos fedora"\n')).toBe("rhel")
  expect(linuxFamilyFrom('ID="opensuse-tumbleweed"\nID_LIKE="opensuse suse"\n')).toBe("suse")
  expect(linuxFamilyFrom("ID=nixos\n")).toBeNull()
  expect(linuxFamilyFrom("")).toBeNull()
  expect(installHelp("git", "linux", null).command).toBeNull()
  // Debian's gh needs a package source first; RHEL's git is not in git's own list.
  expect(installHelp("gh", "linux", "debian")).toEqual({ command: null, link: "https://github.com/cli/cli#installation" })
  expect(installHelp("git", "linux", "rhel").command).toBeNull()
  expect(installHelp("tmux", "win32", null).command).toBeNull()
  expect(installHelp("herdr", "linux", null).command).toBe("curl -fsSL https://herdr.dev/install.sh | sh")
})
