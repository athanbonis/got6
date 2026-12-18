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

// One family: the kit's font stack and type scale are the ones the structured artifacts use.
test("kit font stack and type scale match the app and web/src/artifact.css", async () => {
  const kit = readFileSync("src/server/kit/assets/kit.css", "utf8")
  const web = readFileSync("web/src/styles.css", "utf8")
  const ak = readFileSync("web/src/artifact.css", "utf8")
  const stack = (css: string, name: string): string | undefined => new RegExp(`--${name}:\\s*([^;]+);`).exec(css)?.[1]?.replace(/\s+/g, "")
  expect(stack(kit, "font")).toBe(stack(web, "font-ui"))
  const px = (name: string): string | undefined => new RegExp(`--t-${name}:([0-9.]+px)`).exec(kit)?.[1]
  const rule = (sel: string): string => new RegExp(`${sel.replace(/[.]/g, "\\.")} \\{([^}]*)\\}`).exec(ak)?.[1] ?? ""
  expect(rule(".ak")).toContain(`font-size: ${px("md")}`)
  expect(rule(".ak-title")).toContain(`font-size: ${px("xl")}`)
  expect(rule(".ak-section h3")).toContain(`font-size: ${px("lg")}`)
  expect(rule(".ak-note")).toContain(`font-size: ${px("sm")}`)
  expect(rule(".ak-eyebrow")).toContain(`font-size: ${px("xs")}`)
  expect(rule(".ak-stat b")).toContain(`${px("2xl")}/1.1`)
})

test("the served kit carries Lato 400 and 700 inline, so no network is needed", async () => {
  const css = await readKitCss()
  for (const weight of [400, 700]) expect(css).toMatch(new RegExp(`@font-face\\{font-family:Lato;font-style:normal;font-weight:${weight};[^}]*url\\(data:font/woff2;base64,[A-Za-z0-9+/=]{1000,}\\)`))
  expect(css).not.toMatch(/https?:\/\//)
})
