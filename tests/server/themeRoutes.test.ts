import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { MAX_CUSTOM_THEMES } from "../../src/shared/customThemes.js"
import { themeById, type ThemeTokens } from "../../src/shared/themes.js"
import { createMemoryCustomThemes, type CustomThemes } from "../../src/server/settings/customThemes.js"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"
import { registerThemeRoutes } from "../../src/server/settings/themeRoutes.js"

function tokens(): ThemeTokens {
  const found = themeById("ocean")
  if (found === null) throw new Error("ocean is missing")
  return found.tokens
}

let app: FastifyInstance
let store: CustomThemes
let count = 0

beforeEach(async () => {
  count = 0
  store = createMemoryCustomThemes({ persist: async () => undefined, initial: [], newId: () => `custom-${(count++).toString(16).padStart(8, "0")}` })
  app = Fastify()
  registerThemeRoutes(app, store)
  await app.ready()
})
afterEach(async () => {
  await app.close()
})

const post = (payload: unknown, headers: Record<string, string> = {}) => app.inject({ method: "POST", url: "/api/themes", payload: JSON.stringify(payload), headers: { "content-type": "application/json", ...headers } })

describe("theme routes", () => {
  test("saves a valid theme and lists it", async () => {
    const made = await post({ name: "Mine", tokens: tokens() })
    expect(made.statusCode).toBe(201)
    expect(made.json().theme.name).toBe("Mine")
    const listed = await app.inject({ method: "GET", url: "/api/themes" })
    expect(listed.json().themes.map((theme: { name: string }) => theme.name)).toEqual(["Mine"])
  })

  test("refuses keys that are not tokens, including css", async () => {
    expect((await post({ name: "x", tokens: { ...tokens(), customCss: "body{display:none}" } })).statusCode).toBe(400)
    expect((await post({ name: "x", tokens: tokens(), css: "body{}" })).statusCode).toBe(400)
    expect((await post({ name: "x", tokens: tokens(), script: "alert(1)" })).statusCode).toBe(400)
    expect(store.list()).toEqual([])
  })

  test("refuses bad colours, radius, font and a failing contrast pair", async () => {
    for (const bad of [{ bg: "red" }, { bg: "#fff" }, { text: "url(http://x)" }, { radius: 40 }, { font: "Papyrus" }, { text: "#f2f8fb" }]) {
      expect((await post({ name: "x", tokens: { ...tokens(), ...bad } })).statusCode, JSON.stringify(bad)).toBe(400)
    }
    expect(store.list()).toEqual([])
  })

  test("refuses a body over the size limit", async () => {
    const big = await post({ name: "x", tokens: tokens(), pad: "a".repeat(10_000) })
    expect(big.statusCode).toBe(413)
    expect(store.list()).toEqual([])
  })

  test("refuses the 21st theme", async () => {
    for (let at = 0; at < MAX_CUSTOM_THEMES; at += 1) expect((await post({ name: `T${at}`, tokens: tokens() })).statusCode).toBe(201)
    const over = await post({ name: "More", tokens: tokens() })
    expect(over.statusCode).toBe(409)
    expect(store.list().length).toBe(MAX_CUSTOM_THEMES)
  })

  test("renames, replaces tokens, refuses bad edits", async () => {
    await post({ name: "Mine", tokens: tokens() })
    const put = (payload: unknown) => app.inject({ method: "PUT", url: "/api/themes/custom-00000000", payload: JSON.stringify(payload), headers: { "content-type": "application/json" } })
    expect((await put({ name: "Renamed" })).json().theme.name).toBe("Renamed")
    expect((await put({ tokens: { ...tokens(), accent: "#123456" } })).json().theme.tokens.accent).toBe("#123456")
    expect((await put({ tokens: { ...tokens(), css: "x" } })).statusCode).toBe(400)
    expect((await put({ name: "" })).statusCode).toBe(400)
    expect((await put({})).statusCode).toBe(400)
    expect((await put({ name: "x", other: 1 })).statusCode).toBe(400)
    expect(store.list()[0]?.name).toBe("Renamed")
  })

  test("keeps a draft and deletes a theme; unknown or odd ids are 404", async () => {
    await store.add({ name: "Draft", tokens: tokens() }, { draft: true })
    expect((await app.inject({ method: "POST", url: "/api/themes/custom-00000000/keep" })).json().theme.draft).toBe(false)
    expect((await app.inject({ method: "DELETE", url: "/api/themes/custom-00000000" })).statusCode).toBe(200)
    expect((await app.inject({ method: "DELETE", url: "/api/themes/custom-00000000" })).statusCode).toBe(404)
    expect((await app.inject({ method: "DELETE", url: "/api/themes/..%2Fx" })).statusCode).toBe(404)
    expect((await app.inject({ method: "POST", url: "/api/themes/custom-ffffffff/keep" })).statusCode).toBe(404)
  })

  test("the lead's own calls cannot change themes", async () => {
    const lead = { [LEAD_HEADER]: "1" }
    expect((await post({ name: "x", tokens: tokens() }, lead)).statusCode).toBe(403)
    await store.add({ name: "D", tokens: tokens() }, { draft: true })
    expect((await app.inject({ method: "POST", url: "/api/themes/custom-00000000/keep", headers: lead })).statusCode).toBe(403)
    expect((await app.inject({ method: "DELETE", url: "/api/themes/custom-00000000", headers: lead })).statusCode).toBe(403)
    expect((await app.inject({ method: "PUT", url: "/api/themes/custom-00000000", payload: "{}", headers: { ...lead, "content-type": "application/json" } })).statusCode).toBe(403)
    expect(store.list()[0]?.draft).toBe(true)
  })
})
