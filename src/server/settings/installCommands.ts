import { readFile } from "node:fs/promises"

// The install command Setup offers for each general tool (agents keep theirs with their own code), copied from the
// tool's own docs. Where those docs give no single command for a system, there is none here and the page links to them:
// never a guess. `sudo` is added to the Linux package commands, which need root. Sources, read 2026-12-16:
//  - git: git-scm.com/install/mac, /windows and /linux
//  - gh: github.com/cli/cli docs/install_macos.md, install_windows.md and install_linux.md. On Debian and Ubuntu the
//    official way first adds a package source, so no one line is offered.
//  - tmux: github.com/tmux/tmux/wiki/Installing (no Windows entry)
//  - herdr: herdr.dev/docs/install/
//  - Orca: github.com/stablyai/orca README. Linux has a choice of files, so no one line is offered.

export type InstallTool = "git" | "gh" | "tmux" | "herdr" | "orca"
export type LinuxFamily = "debian" | "fedora" | "rhel" | "arch" | "suse" | "alpine"

type Target = "win32" | "darwin" | LinuxFamily

const HERDR_SH = "curl -fsSL https://herdr.dev/install.sh | sh"

const COMMANDS: Readonly<Record<InstallTool, Partial<Record<Target, string>>>> = {
  git: {
    win32: "winget install --id Git.Git -e --source winget",
    darwin: "brew install git",
    debian: "sudo apt-get install git",
    fedora: "sudo dnf install git",
    arch: "sudo pacman -S git",
    suse: "sudo zypper install git",
    alpine: "sudo apk add git",
  },
  gh: {
    win32: "winget install --id GitHub.cli --source winget",
    darwin: "brew install gh",
    fedora: "sudo dnf install gh",
    arch: "sudo pacman -S github-cli",
  },
  tmux: {
    darwin: "brew install tmux",
    debian: "sudo apt install tmux",
    fedora: "sudo dnf install tmux",
    rhel: "sudo yum install tmux",
    arch: "sudo pacman -S tmux",
    suse: "sudo zypper install tmux",
  },
  herdr: {
    win32: 'powershell -ExecutionPolicy Bypass -c "irm https://herdr.dev/install.ps1 | iex"',
  },
  orca: { darwin: "brew install --cask stablyai/orca/orca" },
}

const LINKS: Readonly<Record<InstallTool, string>> = {
  git: "https://git-scm.com/install",
  gh: "https://github.com/cli/cli#installation",
  tmux: "https://github.com/tmux/tmux/wiki/Installing",
  herdr: "https://herdr.dev/docs/install/",
  orca: "https://orca.dev/docs/install",
}

// command null: the docs give no single one for this system (or the Linux system is not known).
export function installHelp(tool: InstallTool, platform: NodeJS.Platform, linux: LinuxFamily | null): { command: string | null; link: string } {
  const link = LINKS[tool]
  // herdr's script is the same for macOS and any Linux.
  if (tool === "herdr" && (platform === "darwin" || platform === "linux")) return { command: HERDR_SH, link }
  const target = platform === "win32" || platform === "darwin" ? platform : platform === "linux" ? linux : null
  return { command: target === null ? null : (COMMANDS[tool][target] ?? null), link }
}

const FAMILIES: readonly (readonly [LinuxFamily, readonly string[]])[] = [
  ["debian", ["debian", "ubuntu"]],
  // Before fedora: these also say they are like fedora.
  ["rhel", ["rhel", "centos"]],
  ["fedora", ["fedora"]],
  ["arch", ["arch"]],
  ["suse", ["suse", "opensuse"]],
  ["alpine", ["alpine"]],
]

// The package family named in /etc/os-release (ID, then ID_LIKE); null when it is not one of ours.
export function linuxFamilyFrom(osRelease: string): LinuxFamily | null {
  const value = (key: string): string[] => {
    const line = osRelease.split("\n").find((candidate) => candidate.startsWith(`${key}=`))
    return (line?.slice(key.length + 1) ?? "").trim().replace(/^["']|["']$/g, "").toLowerCase().split(/\s+/).filter((word) => word !== "")
  }
  for (const words of [value("ID"), value("ID_LIKE")]) {
    const family = FAMILIES.find(([, names]) => names.some((name) => words.includes(name)))
    if (family) return family[0]
  }
  return null
}

export async function readLinuxFamily(platform: NodeJS.Platform): Promise<LinuxFamily | null> {
  if (platform !== "linux") return null
  return linuxFamilyFrom(await readFile("/etc/os-release", "utf8").catch(() => ""))
}
