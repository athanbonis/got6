import { expect, test } from "vitest"
import { installHelp, linuxFamilyFrom } from "../../src/server/settings/installCommands.js"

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
  expect(installHelp("git", "linux", "arch").command).toBe("sudo pacman -S git")
})
