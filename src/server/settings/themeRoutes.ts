import type { FastifyInstance, FastifyReply } from "fastify"
import { checkCustomTheme, checkThemeName, isCustomThemeId, THEME_BODY_LIMIT, type CustomCheck } from "../../shared/customThemes.js"
import { isRecord } from "../../shared/guards.js"
import type { ThemeTokens } from "../../shared/themes.js"
import type { CustomThemes } from "./customThemes.js"
import { fromLead } from "../core/leadHeader.js"

const FULL_TEXT = { full: "You have 20 themes. Delete one first.", drafts_full: "Too many drafts. Keep or delete some first." } as const

// The owner's own themes. Owner only: the lead has make_theme, which only makes drafts. Bodies are tokens, never CSS.
export function registerThemeRoutes(app: FastifyInstance, themes: CustomThemes): void {
  const owner = (request: Parameters<typeof fromLead>[0], reply: FastifyReply): boolean => {
    if (!fromLead(request)) return true
    void reply.code(403).send({ error: "forbidden" })
    return false
  }
  const bad = (reply: FastifyReply, error: string) => reply.code(400).send({ error })

  app.get("/api/themes", async () => ({ themes: themes.list() }))

  app.post("/api/themes", { bodyLimit: THEME_BODY_LIMIT }, async (request, reply) => {
    if (!owner(request, reply)) return reply
    const checked: CustomCheck = checkCustomTheme(request.body)
    if (!checked.ok) return bad(reply, checked.error)
    const added = await themes.add({ name: checked.name, tokens: checked.tokens }, { draft: false })
    return added.ok ? reply.code(201).send({ theme: added.theme }) : reply.code(409).send({ error: FULL_TEXT[added.error] })
  })

  // Rename, replace tokens, or both. Same checks as a new theme.
  app.put<{ Params: { id: string } }>("/api/themes/:id", { bodyLimit: THEME_BODY_LIMIT }, async (request, reply) => {
    if (!owner(request, reply)) return reply
    if (!isCustomThemeId(request.params.id)) return reply.code(404).send({ error: "not_found" })
    const body = request.body
    if (!isRecord(body) || Object.keys(body).some((key) => key !== "name" && key !== "tokens")) return bad(reply, "Only name and tokens are allowed.")
    const name = body.name === undefined ? undefined : checkThemeName(body.name)
    if (name === null) return bad(reply, "name: 1 to 40 plain characters.")
    let tokens: ThemeTokens | undefined
    if (body.tokens !== undefined) {
      // Checked like a new theme, so a bad key, colour or failing pair is refused the same way.
      const checked = checkCustomTheme({ name: name ?? "Theme", tokens: body.tokens })
      if (!checked.ok) return bad(reply, checked.error)
      tokens = checked.tokens
    } else if (name === undefined) return bad(reply, "Send name or tokens.")
    const done = await themes.update(request.params.id, { ...(name === undefined ? {} : { name }), ...(tokens === undefined ? {} : { tokens }) })
    return done === null ? reply.code(404).send({ error: "not_found" }) : { theme: done }
  })

  // The owner keeps a draft the lead made.
  app.post<{ Params: { id: string } }>("/api/themes/:id/keep", async (request, reply) => {
    if (!owner(request, reply)) return reply
    if (!isCustomThemeId(request.params.id)) return reply.code(404).send({ error: "not_found" })
    const done = await themes.keep(request.params.id)
    return done === null ? reply.code(404).send({ error: "not_found" }) : { theme: done }
  })

  app.delete<{ Params: { id: string } }>("/api/themes/:id", async (request, reply) => {
    if (!owner(request, reply)) return reply
    if (!isCustomThemeId(request.params.id)) return reply.code(404).send({ error: "not_found" })
    return (await themes.remove(request.params.id)) ? { ok: true } : reply.code(404).send({ error: "not_found" })
  })
}
