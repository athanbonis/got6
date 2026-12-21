import { expect, test } from "vitest"
import { checkNewSpace, createNewSpace, EMPTY_SPACE_TEXT, nameFromRepo, type NewSpaceDeps } from "../../web/src/newSpace.js"

test("the form is checked like the server does, with plain text for each problem", () => {
  expect(checkNewSpace({ name: " shop ", emoji: "", repo: "" }, [])).toEqual({ ok: true, name: "shop", emoji: "", repo: null })
  expect(checkNewSpace({ name: "shop", emoji: "", repo: " acme/shop " }, [])).toEqual({ ok: true, name: "shop", emoji: "", repo: "acme/shop" })
  expect(checkNewSpace({ name: "Shop", emoji: "", repo: "" }, ["shop"])).toEqual({ ok: false, error: "A project with that name already exists." })
  expect(checkNewSpace({ name: "", emoji: "", repo: "" }, [])).toMatchObject({ ok: false })
  expect(checkNewSpace({ name: "shop", emoji: "", repo: "not a repo" }, [])).toEqual({ ok: false, error: "Use org/repo or https://github.com/org/repo." })
})

test("a repo suggests the project's name", () => {
  expect(nameFromRepo("https://github.com/acme/shop.git")).toBe("shop")
  expect(nameFromRepo("nope")).toBe("")
})

function deps(calls: string[], over: Partial<NewSpaceDeps> = {}): NewSpaceDeps {
  return {
    clone: async (repo) => {
      calls.push(`clone ${repo}`)
      return { ok: true, path: "/f/shop" }
    },
    create: async (name, folder) => {
      calls.push(`create ${name} ${folder}`)
      return { ok: true, workspaceId: "w1" }
    },
    setEmoji: async (id, emoji) => calls.push(`emoji ${id} ${emoji}`),
    setMode: async (id, mode) => {
      calls.push(`mode ${id} ${mode}`)
      return { ok: true }
    },
    ...over,
  }
}

test("clones, creates, then sets the emoji and a mode other than the default", async () => {
  const calls: string[] = []
  const phases: string[] = []
  const result = await createNewSpace({ ok: true, name: "shop", emoji: "🛒", repo: "acme/shop" }, "ask", deps(calls), (phase) => phases.push(phase))
  expect(result).toEqual({ ok: true, workspaceId: "w1", modeSaved: true, resumed: null })
  expect(calls).toEqual(["clone acme/shop", "create shop /f/shop", "emoji w1 🛒", "mode w1 ask"])
  expect(phases).toEqual(["cloning", "creating"])
})

test("an empty project makes no clone, and the default mode is not saved", async () => {
  const calls: string[] = []
  expect(await createNewSpace({ ok: true, name: "shop", emoji: "", repo: null }, "auto", deps(calls))).toMatchObject({ ok: true })
  expect(calls).toEqual(["create shop null"])
})

test("a failed clone stops before creating; a failed mode save keeps the project", async () => {
  const calls: string[] = []
  const failedClone = await createNewSpace({ ok: true, name: "shop", emoji: "", repo: "acme/shop" }, "auto", deps(calls, { clone: async () => ({ ok: false, error: "auth" }) }))
  expect(failedClone).toEqual({ ok: false, error: "Could not reach that repo. Sign in with gh or git first." })
  expect(calls).toEqual([])
  const noMode = await createNewSpace({ ok: true, name: "shop", emoji: "", repo: null }, "edits", deps([], { setMode: async () => ({ ok: false }) }))
  expect(noMode).toEqual({ ok: true, workspaceId: "w1", modeSaved: false, resumed: null })
  const failedCreate = await createNewSpace({ ok: true, name: "shop", emoji: "", repo: null }, "auto", deps([], { create: async () => ({ ok: false, error: "name_taken" }) }))
  expect(failedCreate).toEqual({ ok: false, error: "A project with that name already exists." })
})

test("a project without a repo is always a plain folder", () => {
  expect(EMPTY_SPACE_TEXT).toEqual({ option: "A plain folder, no repo", hint: "Leave empty for a plain folder with SPACE.md. Attach repos later in Settings." })
})
