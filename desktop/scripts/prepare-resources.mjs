// Gets everything the desktop bundle ships, before `tauri build`:
// - src-tauri/binaries/got6-node-<target>[.exe]: a pinned Node, checked against its SHA256 (the Tauri sidecar;
//   not named plain "node", which a Linux package would install as /usr/bin/node).
// - src-tauri/got6/: the built server and web app, the hook scripts and production node_modules.
// It builds into its own staging folder and never writes the repo's dist/.
//
//   node scripts/prepare-resources.mjs [--target <rust target triple>] [--node-only]
// Without --target it uses the target `tauri build` passes, else the rustc host.
import { createHash } from "node:crypto"
import { spawnSync } from "node:child_process"
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, chmodSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

// Node 24 LTS, the version CI tests Got6 on. To move it: change the version and copy the hashes from https://nodejs.org/dist/v<version>/SHASUMS256.txt.
const NODE_VERSION = "24.24.0"
const NODE_BUILDS = {
  "x86_64-pc-windows-msvc": { name: "win-x64", ext: "zip", sha256: "97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc" },
  "aarch64-pc-windows-msvc": { name: "win-arm64", ext: "zip", sha256: "e182bd1026a6811c5ef22d8380dcc0bbb78006f752ee911f830f9b418e0da22f" },
  "x86_64-apple-darwin": { name: "darwin-x64", ext: "tar.gz", sha256: "584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272" },
  "aarch64-apple-darwin": { name: "darwin-arm64", ext: "tar.gz", sha256: "a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14" },
  "x86_64-unknown-linux-gnu": { name: "linux-x64", ext: "tar.gz", sha256: "dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937" },
  "aarch64-unknown-linux-gnu": { name: "linux-arm64", ext: "tar.gz", sha256: "b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8" },
}

const desktop = fileURLToPath(new URL("..", import.meta.url))
const repo = path.resolve(desktop, "..")
const tauriDir = path.join(desktop, "src-tauri")
const binDir = path.join(tauriDir, "binaries")
const staging = path.join(tauriDir, "got6")

function run(program, args, cwd) {
  console.log(`> ${program} ${args.join(" ")}`)
  // pnpm is a .cmd shim on Windows, so it goes through cmd; the arguments are this script's own paths and flags.
  const shell = process.platform === "win32" && program === "pnpm"
  const quoted = shell ? args.map((arg) => (/[\s&^|<>()]/.test(arg) ? `"${arg}"` : arg)) : args
  const result = spawnSync(shell ? `${program} ${quoted.join(" ")}` : program, shell ? [] : args, { cwd, stdio: "inherit", shell })
  if (result.status !== 0) throw new Error(`${program} ${args[0]} failed`)
}

function hostTarget() {
  const rustc = spawnSync("rustc", ["-vV"], { encoding: "utf8" })
  const host = rustc.status === 0 ? /^host: (\S+)$/m.exec(rustc.stdout)?.[1] : undefined
  if (host) return host
  const arch = process.arch === "arm64" ? "aarch64" : "x86_64"
  if (process.platform === "win32") return `${arch}-pc-windows-msvc`
  if (process.platform === "darwin") return `${arch}-apple-darwin`
  return `${arch}-unknown-linux-gnu`
}

function targetArg() {
  const at = process.argv.indexOf("--target")
  if (at !== -1) return process.argv[at + 1]
  return process.env.TAURI_ENV_TARGET_TRIPLE || hostTarget()
}

function sha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex")
}

async function download(url, file) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Download failed (${response.status}): ${url}`)
  writeFileSync(file, Buffer.from(await response.arrayBuffer()))
}

async function prepareNode(target) {
  const build = NODE_BUILDS[target]
  if (!build) throw new Error(`No Node build pinned for ${target}`)
  const exe = target.includes("windows") ? ".exe" : ""
  const out = path.join(binDir, `got6-node-${target}${exe}`)
  const stamp = `${out}.version`
  if (existsSync(out) && existsSync(stamp) && readFileSync(stamp, "utf8").trim() === NODE_VERSION) {
    console.log(`Node ${NODE_VERSION} for ${target} is already there.`)
    return
  }
  const base = `https://nodejs.org/dist/v${NODE_VERSION}`
  const archiveName = `node-v${NODE_VERSION}-${build.name}.${build.ext}`
  // A fresh, empty folder for the download and what comes out of it.
  const work = mkdtempSync(path.join(os.tmpdir(), "got6-node-"))
  try {
    const sums = path.join(work, "SHASUMS256.txt")
    await download(`${base}/SHASUMS256.txt`, sums)
    const listed = readFileSync(sums, "utf8").split("\n").find((line) => line.trim().endsWith(`  ${archiveName}`))
    if (listed?.split(/\s+/)[0] !== build.sha256) throw new Error(`SHASUMS256.txt does not list the pinned hash for ${archiveName}`)
    const archive = path.join(work, archiveName)
    console.log(`Downloading ${archiveName}`)
    await download(`${base}/${archiveName}`, archive)
    const actual = sha256(archive)
    if (actual !== build.sha256) throw new Error(`SHA256 mismatch for ${archiveName}: ${actual}`)
    const unpacked = path.join(work, "unpacked")
    mkdirSync(unpacked)
    // Windows' own tar (bsdtar) reads zip files; Git Bash's GNU tar does not.
    const tar = process.platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar"
    run(tar, ["-xf", archive, "-C", unpacked], work)
    const root = path.join(unpacked, `node-v${NODE_VERSION}-${build.name}`)
    const binary = exe ? path.join(root, "node.exe") : path.join(root, "bin", "node")
    mkdirSync(binDir, { recursive: true })
    copyFileSync(binary, out)
    if (!exe) chmodSync(out, 0o755)
    copyFileSync(path.join(root, "LICENSE"), path.join(binDir, "NODE_LICENSE"))
    writeFileSync(stamp, `${NODE_VERSION}\n`)
    console.log(`Node ${NODE_VERSION} for ${target}: ${path.relative(desktop, out)}`)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

function prepareGot6() {
  rmSync(staging, { recursive: true, force: true })
  mkdirSync(staging, { recursive: true })
  const dist = path.join(staging, "dist")
  run("pnpm", ["install", "--frozen-lockfile"], repo)
  run("pnpm", ["exec", "tsc", "-p", "tsconfig.build.json", "--outDir", dist], repo)
  run("pnpm", ["exec", "vite", "build", "--outDir", path.join(dist, "web"), "--emptyOutDir"], repo)
  // installHook.ts finds the hooks at <dist>/../src/hook.
  const hookDir = path.join(staging, "src", "hook")
  mkdirSync(hookDir, { recursive: true })
  for (const name of readdirSync(path.join(repo, "src", "hook"))) {
    if (name.endsWith(".mjs")) copyFileSync(path.join(repo, "src", "hook", name), path.join(hookDir, name))
  }
  // The built-in extension the server finds at <dist>/../extensions/code-health (tests are left out).
  cpSync(path.join(repo, "extensions", "code-health"), path.join(staging, "extensions", "code-health"), { recursive: true, filter: (source) => path.basename(source) !== "test" })
  // The same files the npm package ships: What's new reads CHANGELOG.md, third-party/ holds the bundled licenses.
  for (const name of ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "CHANGELOG.md", "LICENSE"]) copyFileSync(path.join(repo, name), path.join(staging, name))
  cpSync(path.join(repo, "third-party"), path.join(staging, "third-party"), { recursive: true })
  // Hoisted: a plain node_modules without symlinks, which the bundlers copy as is.
  run("pnpm", ["install", "--prod", "--frozen-lockfile", "--ignore-scripts", "--config.node-linker=hoisted"], staging)
  rmSync(path.join(staging, "pnpm-lock.yaml"))
  rmSync(path.join(staging, "pnpm-workspace.yaml"))
  // The Node license ships next to the code too.
  if (existsSync(path.join(binDir, "NODE_LICENSE"))) cpSync(path.join(binDir, "NODE_LICENSE"), path.join(staging, "NODE_LICENSE"))
  console.log(`Got6 staged in ${path.relative(desktop, staging)}`)
}

const target = targetArg()
await prepareNode(target)
if (!process.argv.includes("--node-only")) prepareGot6()
