import { readFileSync } from "node:fs"
import Fastify from "fastify"
import { expect, test } from "vitest"
import { isPublicRoute } from "../../src/server/core/publicFiles.js"
import { isKitRoute, isKitTemplate, KIT_CSS_PATH, KIT_TEMPLATES, kitTemplatePath, readKitCss, readKitTemplate } from "../../src/server/kit/kitAssets.js"
import { registerKitRoutes } from "../../src/server/kit/kitRoutes.js"
import { deviceAccess } from "../../src/server/phone/deviceGate.js"

const app = Fastify()
registerKitRoutes(app)

test("the stylesheet path is /kit/kit.css and readKitCss returns the file", async () => {
  expect(KIT_CSS_PATH).toBe("/kit/kit.css")
  const css = await readKitCss()
  expect(css).toContain(".callout")
  expect(css).toContain("--needs")
})

test("GET /kit/kit.css answers CSS, no-cache, with no cookie", async () => {
  const res = await app.inject({ method: "GET", url: KIT_CSS_PATH })
  expect(res.statusCode).toBe(200)
  expect(res.headers["content-type"]).toBe("text/css; charset=utf-8")
  expect(res.headers["cache-control"]).toBe("no-cache")
  expect(res.body).toBe(await readKitCss())
})

test("the three templates are served, link the shared kit and bring no CSS, script or network of their own", async () => {
  for (const name of KIT_TEMPLATES) {
    const res = await app.inject({ method: "GET", url: kitTemplatePath(name) })
    expect(res.statusCode).toBe(200)
    expect(res.headers["content-type"]).toBe("text/html; charset=utf-8")
    expect(res.body).toBe(await readKitTemplate(name))
    expect(res.body).toContain('<link rel="stylesheet" href="/kit/kit.css">')
    expect(res.body).not.toMatch(/<style|<script|https?:\/\//i)
    expect(res.body).toContain('name="viewport"')
  }
})

test("any other template name is 404, including path tricks", async () => {
  for (const url of ["/kit/templates/nope.html", "/kit/templates/report", "/kit/templates/..%2Fkit.css", "/kit/templates/report.html.bak"]) {
    expect((await app.inject({ method: "GET", url })).statusCode, url).toBe(404)
  }
  expect(isKitTemplate("report")).toBe(true)
  expect(isKitTemplate("../kit.css")).toBe(false)
})

test("kit routes skip the session cookie and are open on the phone listener", () => {
  expect(isKitRoute(KIT_CSS_PATH)).toBe(true)
  expect(isPublicRoute(KIT_CSS_PATH, "GET")).toBe(true)
  expect(isPublicRoute("/kit/templates/:file", "GET")).toBe(true)
  expect(isPublicRoute(KIT_CSS_PATH, "POST")).toBe(false)
  expect(isPublicRoute("/kit/other", "GET")).toBe(false)
  expect(deviceAccess("GET", KIT_CSS_PATH, [])).toBe("open")
  expect(deviceAccess("GET", "/kit/templates/:file", [])).toBe("open")
})

// Tokens match the app's own styles, light and dark.
test("kit colours are the same as web/src/styles.css", () => {
  const kit = readFileSync("src/server/kit/assets/kit.css", "utf8")
  const web = readFileSync("web/src/styles.css", "utf8")
  const pairs: Array<[string, string]> = [["bg", "bg"], ["text", "text"], ["muted", "muted"], ["panel", "panel"], ["surface", "surface-2"], ["border", "border"], ["line", "line-strong"], ["needs", "needs-text"], ["needs-bg", "needs-soft"], ["needs-line", "needs-line"], ["ok", "working-text"], ["warn", "warn-text"], ["info", "link"]]
  const value = (css: string, name: string): string | undefined => new RegExp(`--${name}:\\s*(light-dark\\([^)]*\\))`).exec(css)?.[1]?.replace(/\s+/g, "")
  for (const [k, w] of pairs) expect(value(kit, k), k).toBe(value(web, w))
})
