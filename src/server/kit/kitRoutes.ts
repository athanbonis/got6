import type { FastifyInstance } from "fastify"
import { isKitTemplate, KIT_CSS_PATH, KIT_TEMPLATE_ROUTE, readKitCss, readKitTemplate } from "./kitAssets.js"

// GET /kit/kit.css and /kit/templates/<name>.html. Public like the app icons: the files hold nothing private,
// and a page opened from a phone or a preview must load the stylesheet without the cookie.

const NO_CACHE = "no-cache"

export function registerKitRoutes(app: FastifyInstance): void {
  app.get(KIT_CSS_PATH, async (_request, reply) => reply.header("cache-control", NO_CACHE).type("text/css; charset=utf-8").send(await readKitCss()))
  app.get(KIT_TEMPLATE_ROUTE, async (request, reply) => {
    const file = typeof request.params === "object" && request.params !== null && "file" in request.params ? String(request.params.file) : ""
    const name = file.endsWith(".html") ? file.slice(0, -".html".length) : ""
    if (!isKitTemplate(name)) return reply.code(404).send({ error: "not_found" })
    return reply.header("cache-control", NO_CACHE).type("text/html; charset=utf-8").send(await readKitTemplate(name))
  })
}
