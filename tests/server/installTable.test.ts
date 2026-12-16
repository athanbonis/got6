import { expect, test } from "vitest"
import { installFolders, installSpecs } from "../../src/server/engine/adapters.js"
import { planView } from "../../src/server/install/installPlan.js"
import { installReason, plainOutput } from "../../src/server/install/installReason.js"
import { findProgram } from "../../src/server/shell/programPath.js"
import { INSTALL_TOOLS } from "../../src/shared/install.js"

const PLATFORMS: NodeJS.Platform[] = ["linux", "darwin", "win32", "freebsd"]

test("the table has exactly claude, codex and agy, one row each", () => {
  expect(installSpecs().map((spec) => spec.tool)).toEqual([...INSTALL_TOOLS])
})

test("no command in the table uses sudo or asks for a password, and each is a vendor's own https address", () => {
  for (const spec of installSpecs()) {
    for (const platform of PLATFORMS) {
      const row = spec.row(platform)
      if (row === null) continue
      const text = `${row.command} ${row.script ?? ""}`
      expect(text, `${spec.tool} ${platform}`).not.toMatch(/sudo|doas|\bsu\b|pkexec|passw/i)
      expect(row.command, `${spec.tool} ${platform}`).toMatch(/https:\/\/(claude\.ai|chatgpt\.com|antigravity\.google)\//)
      expect(row.command).not.toMatch(/http:\/\//)
      expect(row.command).not.toMatch(/npm|pip|brew|apt|winget/)
    }
    expect(spec.edits("linux") ?? "").not.toMatch(/sudo/i)
  }
})

test("what runs is what is shown: Codex's quiet switch is in the command, on the shell that reads it", () => {
  const codex = installSpecs().find((spec) => spec.tool === "codex")!
  expect(codex.row("linux")).toEqual({ command: "curl -fsSL https://chatgpt.com/codex/install.sh | CODEX_NON_INTERACTIVE=1 sh", shell: "sh", needs: ["curl", "sh"] })
  const windows = codex.row("win32")!
  expect(windows.command).toContain("CODEX_NON_INTERACTIVE")
  expect(windows.command).toContain(windows.script!)
})

test("no row on a system the vendors do not cover: a link, never a guess", () => {
  for (const spec of installSpecs()) {
    expect(spec.row("freebsd")).toBeNull()
    expect(planView(spec, "freebsd", () => true)).toMatchObject({ mode: "link", command: null, why: "No official installer for this system." })
  }
})

test("a missing helper program makes the command copy-only, with the reason", () => {
  const claude = installSpecs().find((spec) => spec.tool === "claude")!
  expect(planView(claude, "linux", () => true)).toMatchObject({ mode: "run", why: null, command: "curl -fsSL https://claude.ai/install.sh | bash" })
  const view = planView(claude, "linux", (program) => program !== "curl")
  expect(view).toMatchObject({ mode: "copy", command: "curl -fsSL https://claude.ai/install.sh | bash" })
  expect(view.why).toBe("This needs curl, which is not installed. Install it first, then run this.")
})

test("the folders are absolute, and other programs have none", () => {
  for (const tool of INSTALL_TOOLS) {
    expect(installFolders(tool, {}, "linux", "/home/a")).toEqual(["/home/a/.local/bin"])
    expect(installFolders(tool, {}, "linux", "")).toEqual([])
  }
  expect(installFolders("kimi", {}, "linux", "/home/a")).toEqual([])
  expect(installFolders("codex", { LOCALAPPDATA: "relative" }, "win32", "C:\\u")).toEqual([])
})

test("the reason is short and real", () => {
  const base = { code: 1, error: null, stopped: null, output: "", label: "Claude Code", timeoutMinutes: 10 }
  expect(installReason({ ...base, stopped: "cancel" })).toBe("You stopped it.")
  expect(installReason({ ...base, stopped: "timeout" })).toBe("It took longer than 10 minutes, so it was stopped.")
  expect(installReason({ ...base, error: "ENOENT" })).toBe("The installer could not start (ENOENT).")
  expect(installReason({ ...base, output: "curl: (6) Could not resolve host: claude.ai" })).toBe("The download failed. Check your network.")
  expect(installReason({ ...base, output: "line one\n\u001b[31mNo space left\u001b[0m\n" })).toBe("No space left")
  expect(installReason({ ...base, output: "curl: (22) The requested URL returned error: 403" })).toBe("The download failed.")
  expect(installReason({ ...base, code: 0, output: "" })).toBe("The installer ended but Claude Code was not found. Check your network.")
  expect(installReason({ ...base, code: 0, output: "done?" })).toBe("The installer ended but Claude Code was not found.")
  expect(installReason({ ...base, code: 3 })).toBe("The installer stopped with code 3.")
  expect(installReason({ ...base, output: "x".repeat(400) }).length).toBeLessThanOrEqual(160)
  expect(plainOutput("a\rb\n\u001b[1mc\u001b[0m\u0007")).toBe("b\nc")
})

test("findProgram looks in the extra folders after PATH, only by absolute folder", () => {
  expect(findProgram("definitely-not-a-program", { PATH: "/nonexistent-a" }, "linux", process.execPath, ["/nonexistent-b", "relative/dir"])).toEqual({ ok: false, reason: "missing" })
})

test("what an installer says it edits, as seen in a real run on Linux: claude nothing, codex and agy name the files", async () => {
  const { CLAUDE_INSTALL } = await import("../../src/server/engine/claude/claudeInstall.js")
  const { CODEX_INSTALL } = await import("../../src/server/engine/codex/codexInstall.js")
  const { AGY_INSTALL } = await import("../../src/server/engine/antigravity/antigravityInstall.js")
  expect(CLAUDE_INSTALL.edits("linux")).toBeNull()
  expect(CODEX_INSTALL.edits("linux")).toMatch(/shell startup file/)
  expect(AGY_INSTALL.edits("linux")).toMatch(/startup files/)
})
