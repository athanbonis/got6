import { expect, test } from "vitest"
import { checkAccountFolder, type FolderRules } from "../../src/server/usage/accountFolder.js"

const win: FolderRules = { platform: "win32", homedir: "C:\\Users\\me", defaultFolder: "C:\\Users\\me\\.claude", dataDir: "C:\\Users\\me\\.got6", taken: [] }
const nix: FolderRules = { platform: "linux", homedir: "/home/me", defaultFolder: "/home/me/.claude", dataDir: "/home/me/.got6", taken: [] }

test("an absolute folder is kept, and a leading ~ is the home folder", () => {
  expect(checkAccountFolder("C:\\Users\\me\\.claude-smt", win)).toEqual({ folder: "C:\\Users\\me\\.claude-smt" })
  expect(checkAccountFolder("  ~/.claude-smt ", win)).toEqual({ folder: "C:\\Users\\me\\.claude-smt" })
  expect(checkAccountFolder("~/.claude-smt", nix)).toEqual({ folder: "/home/me/.claude-smt" })
  expect(checkAccountFolder("/home/me/x/../.claude-smt/", nix)).toEqual({ folder: "/home/me/.claude-smt" })
})

test("relative, network, empty and odd paths are refused", () => {
  for (const bad of ["", "   ", ".claude-smt", "./x", "~other/x", "\\x", "\\\\server\\share\\x", "//server/share", "C:relative", "C:\\a\nb", 5, null, "C:\\" + "a".repeat(1100)]) expect(checkAccountFolder(bad, win)).toEqual({ error: "bad_folder" })
  for (const bad of ["x", "./x", "~user/x", "/a\u0000b"]) expect(checkAccountFolder(bad, nix)).toEqual({ error: "bad_folder" })
})

test("the default login folder, Got6's data folder and a taken folder are refused", () => {
  expect(checkAccountFolder("c:\\users\\ME\\.claude\\", win)).toEqual({ error: "default_folder" })
  expect(checkAccountFolder("~/.claude", nix)).toEqual({ error: "default_folder" })
  expect(checkAccountFolder("/home/me/.got6/accounts/claude/abc123", nix)).toEqual({ error: "bad_folder" })
  expect(checkAccountFolder("/home/me", nix)).toEqual({ error: "bad_folder" })
  expect(checkAccountFolder("C:\\Users\\me\\.GOT6", win)).toEqual({ error: "bad_folder" })
  expect(checkAccountFolder("/home/me/.claude-smt", { ...nix, taken: ["/home/me/.claude-smt/"] })).toEqual({ error: "folder_taken" })
  // Linux paths are case-sensitive.
  expect(checkAccountFolder("/home/me/.Claude", nix)).toEqual({ folder: "/home/me/.Claude" })
  expect(checkAccountFolder("/home/me/.claude-x", { ...nix, defaultFolder: null })).toEqual({ folder: "/home/me/.claude-x" })
})
