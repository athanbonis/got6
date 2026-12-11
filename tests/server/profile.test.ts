import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { defaultDisplayName, gitUserName, localGitConfigPath, MAX_LINK_HOPS, openProfile, readGitConfigFile, type LinkFs } from "../../src/server/settings/profile.js"

let dir: string
const noGit = async (): Promise<string | null> => null
const gitSays = (text: string) => async (): Promise<string | null> => text

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-profile-"))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

test("gitUserName reads name from the [user] section", () => {
  expect(gitUserName("[user]\n\tname = Ada Lovelace\n\temail = ada@example.test\n")).toBe("Ada Lovelace")
  expect(gitUserName("[core]\n  name = nope\n[User]\n  Name=Grace Hopper ; a comment\n")).toBe("Grace Hopper")
  expect(gitUserName('[user]\n  name = "Ada # Byron"  # comment\n')).toBe("Ada # Byron")
  expect(gitUserName("[user]\n  name = First\n  name = Second\n")).toBe("Second")
  expect(gitUserName("\uFEFF[user]\r\n  name = Ada\r\n")).toBe("Ada")
})

test("gitUserName ignores other sections, subsections and missing values", () => {
  expect(gitUserName("")).toBeNull()
  expect(gitUserName("[core]\n  name = Not Me\n")).toBeNull()
  expect(gitUserName('[user "work"]\n  name = Not Me\n')).toBeNull()
  expect(gitUserName("[user]\n  name\n")).toBeNull()
  expect(gitUserName("[user]\n  username = Not Me\n")).toBeNull()
  expect(gitUserName("name = Outside\n")).toBeNull()
})

test("defaultDisplayName: git name, else the OS user name, else You", () => {
  expect(defaultDisplayName("Ada Lovelace", () => "ada")).toBe("Ada Lovelace")
  expect(defaultDisplayName(null, () => "ada")).toBe("ada")
  expect(defaultDisplayName("bad\nname", () => "ada")).toBe("ada")
  expect(defaultDisplayName("x".repeat(41), () => "ada")).toBe("ada")
  expect(defaultDisplayName(null, () => "")).toBe("You")
  expect(
    defaultDisplayName(null, () => {
      throw new Error("no user")
    }),
  ).toBe("You")
})

test("with nothing saved the profile uses the default order", async () => {
  expect((await openProfile(dir, { readGitConfig: gitSays("[user]\nname = Ada Lovelace\n"), userName: () => "ada" })).me()).toEqual({
    displayName: "Ada Lovelace",
    avatar: null,
  })
  expect((await openProfile(dir, { readGitConfig: noGit, userName: () => "ada" })).me()).toEqual({ displayName: "ada", avatar: null })
  expect((await openProfile(dir, { readGitConfig: gitSays("[core]\n"), userName: () => "" })).me()).toEqual({ displayName: "You", avatar: null })
})

test("a saved name wins, survives a reopen, and an empty save resets to the default", async () => {
  const options = { readGitConfig: noGit, userName: () => "ada" }
  const profile = await openProfile(dir, options)
  await profile.setDisplayName("Countess")
  expect(profile.me()).toEqual({ displayName: "Countess", avatar: null })
  expect(JSON.parse(await readFile(path.join(dir, "profile.json"), "utf8"))).toEqual({ displayName: "Countess" })
  expect((await openProfile(dir, options)).me()).toEqual({ displayName: "Countess", avatar: null })
  await profile.setDisplayName(null)
  expect(profile.me()).toEqual({ displayName: "ada", avatar: null })
  expect((await openProfile(dir, options)).me()).toEqual({ displayName: "ada", avatar: null })
})

test("my avatar is saved beside the name and each keeps the other", async () => {
  const options = { readGitConfig: noGit, userName: () => "ada" }
  const profile = await openProfile(dir, options)
  await profile.setAvatar("owl")
  await profile.setDisplayName("Countess")
  expect((await openProfile(dir, options)).me()).toEqual({ displayName: "Countess", avatar: "owl" })
  await profile.setDisplayName(null)
  expect(JSON.parse(await readFile(path.join(dir, "profile.json"), "utf8"))).toEqual({ avatar: "owl" })
  await profile.setAvatar(null)
  expect(JSON.parse(await readFile(path.join(dir, "profile.json"), "utf8"))).toEqual({})
  await writeFile(path.join(dir, "profile.json"), '{"displayName":"Countess","avatar":"dragon"}')
  expect((await openProfile(dir, options)).me()).toEqual({ displayName: "Countess", avatar: null })
})


test("a corrupt or invalid profile file reads as empty", async () => {
  const options = { readGitConfig: noGit, userName: () => "ada" }
  for (const content of ["{not json", "[]", "null", '{"displayName":5}', '{"displayName":"a\\nb"}', '{"displayName":""}']) {
    await writeFile(path.join(dir, "profile.json"), content)
    expect((await openProfile(dir, options)).me()).toEqual({ displayName: "ada", avatar: null })
  }
})

test("a gitconfig reader that throws or never answers falls back without hanging", async () => {
  const throwing = await openProfile(dir, {
    readGitConfig: async () => {
      throw new Error("boom")
    },
    userName: () => "ada",
  })
  expect(throwing.me()).toEqual({ displayName: "ada", avatar: null })
  const started = Date.now()
  const stuck = await openProfile(dir, { readGitConfig: () => new Promise(() => undefined), userName: () => "ada", timeoutMs: 50 })
  expect(stuck.me()).toEqual({ displayName: "ada", avatar: null })
  expect(Date.now() - started).toBeLessThan(2000)
})

test("readGitConfigFile reads a small file and refuses oversized, missing or odd ones", async () => {
  const small = path.join(dir, "small.gitconfig")
  await writeFile(small, "[user]\n  name = Ada\n")
  expect(await readGitConfigFile(small)).toContain("name = Ada")
  const big = path.join(dir, "big.gitconfig")
  await writeFile(big, `[user]\n  name = Ada\n${"# padding\n".repeat(20_000)}`)
  expect(await readGitConfigFile(big)).toBeNull()
  expect(await readGitConfigFile(path.join(dir, "missing"))).toBeNull()
  expect(await readGitConfigFile(dir)).toBeNull()
  const binary = path.join(dir, "binary.gitconfig")
  await writeFile(binary, Buffer.from([0xff, 0xfe, 0x00, 0x5b, 0x00, 0x0a, 0x9f]))
  const text = await readGitConfigFile(binary)
  expect(() => gitUserName(text ?? "")).not.toThrow()
  expect(gitUserName(text ?? "")).toBeNull()
})

test("an invisible or direction-changing default falls through to the next option", async () => {
  expect((await openProfile(dir, { readGitConfig: gitSays("[user]\nname = \u200B\n"), userName: () => "ada" })).me()).toEqual({ displayName: "ada", avatar: null })
  expect((await openProfile(dir, { readGitConfig: gitSays("[user]\nname = Ada\u202Ex\n"), userName: () => "\u2066" })).me()).toEqual({ displayName: "You", avatar: null })
})

const UNC = "\\\\fileserver\\share\\.gitconfig"
const SLASHED = "//fileserver/share/.gitconfig"

// A fake file system: a string entry is a link to that target, null is a regular file.
function fakeLinks(entries: Record<string, string | null>) {
  const touched: string[] = []
  const linkFs: LinkFs = {
    async lstat(file) {
      touched.push(file)
      if (!(file in entries)) throw new Error("ENOENT")
      return { isSymbolicLink: () => entries[file] !== null }
    },
    async readlink(file) {
      touched.push(file)
      const target = entries[file]
      if (typeof target !== "string") throw new Error("EINVAL")
      return target
    },
  }
  return { linkFs, touched }
}

test("the UNC literal really is a UNC path", () => {
  expect(UNC.startsWith("\\\\fileserver\\")).toBe(true)
  expect(UNC).toHaveLength(29)
})

test("localGitConfigPath refuses a remote path without touching it", async () => {
  for (const remote of [UNC, SLASHED]) {
    const { linkFs, touched } = fakeLinks({ [remote]: null })
    expect(await localGitConfigPath(remote, linkFs)).toBeNull()
    expect(touched).toEqual([])
  }
})

test("localGitConfigPath returns a plain local file and null for a missing one", async () => {
  const file = path.join(dir, ".gitconfig")
  expect(await localGitConfigPath(file, fakeLinks({ [file]: null }).linkFs)).toBe(file)
  expect(await localGitConfigPath(file, fakeLinks({}).linkFs)).toBeNull()
})

test("localGitConfigPath follows absolute and relative links to a local file", async () => {
  const link = path.join(dir, ".gitconfig")
  const real = path.join(dir, "dotfiles", "gitconfig")
  expect(await localGitConfigPath(link, fakeLinks({ [link]: real, [real]: null }).linkFs)).toBe(real)
  expect(await localGitConfigPath(link, fakeLinks({ [link]: path.join("dotfiles", "gitconfig"), [real]: null }).linkFs)).toBe(real)
})

test("localGitConfigPath refuses a link hop to a remote path before touching it", async () => {
  const link = path.join(dir, ".gitconfig")
  const middle = path.join(dir, "middle")
  for (const remote of [UNC, SLASHED]) {
    const { linkFs, touched } = fakeLinks({ [link]: middle, [middle]: remote, [remote]: null })
    expect(await localGitConfigPath(link, linkFs)).toBeNull()
    expect(touched).not.toContain(remote)
    expect(touched.some((file) => file.includes("fileserver"))).toBe(false)
  }
})

test("localGitConfigPath gives up on a cycle and on a chain longer than the cap", async () => {
  const a = path.join(dir, "a")
  const b = path.join(dir, "b")
  const cycle = fakeLinks({ [a]: b, [b]: a })
  expect(await localGitConfigPath(a, cycle.linkFs)).toBeNull()
  expect(cycle.touched.length).toBeLessThan(40)

  const chain = (length: number): Record<string, string | null> => {
    const entries: Record<string, string | null> = {}
    for (let index = 0; index < length; index++) entries[path.join(dir, `l${index}`)] = path.join(dir, `l${index + 1}`)
    entries[path.join(dir, `l${length}`)] = null
    return entries
  }
  expect(await localGitConfigPath(path.join(dir, "l0"), fakeLinks(chain(MAX_LINK_HOPS)).linkFs)).toBe(path.join(dir, `l${MAX_LINK_HOPS}`))
  expect(await localGitConfigPath(path.join(dir, "l0"), fakeLinks(chain(MAX_LINK_HOPS + 1)).linkFs)).toBeNull()
})

async function canSymlink(): Promise<boolean> {
  const probe = await mkdtemp(path.join(os.tmpdir(), "got6-link-"))
  try {
    await writeFile(path.join(probe, "target"), "")
    await symlink(path.join(probe, "target"), path.join(probe, "link"), "file")
    return true
  } catch {
    return false
  } finally {
    await rm(probe, { recursive: true, force: true })
  }
}

// Creating symlinks needs Developer Mode or admin on Windows.
test.skipIf(!(await canSymlink()))("localGitConfigPath on real symlinks: local followed, UNC refused", async () => {
  const file = path.join(dir, "real.gitconfig")
  await writeFile(file, "[user]\n  name = Ada\n")
  const local = path.join(dir, "local-link")
  const remote = path.join(dir, "remote-link")
  await symlink(file, local, "file")
  await symlink(UNC, remote, "file")
  expect(await localGitConfigPath(local)).toBe(file)
  expect(await localGitConfigPath(remote)).toBeNull()
})
