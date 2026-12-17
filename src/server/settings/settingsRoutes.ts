import type { FastifyInstance } from "fastify"
import { checkSettingValue, isSettingId } from "../../shared/got6Settings.js"
import { isRecord } from "../../shared/guards.js"
import { fromLead } from "../core/leadHeader.js"
import type { SettingsService } from "./settingsService.js"

const BODY_LIMIT = 1024

// The Settings page. Changes are the owner's alone: never the lead's own calls, a run token or the hook token.
// changed: told after a setting is saved.
export function registerSettingsRoutes(app: FastifyInstance, service: SettingsService, changed?: (id: string) => void): void {
  app.get("/api/settings", async () => service.view())

  app.put("/api/settings", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const body = request.body
    if (!isRecord(body) || !isSettingId(body.id)) return reply.code(400).send({ error: "bad_setting" })
    const value = checkSettingValue(body.id, body.value)
    if (value === null) return reply.code(400).send({ error: "bad_value" })
    try {
      const done = await service.change(body.id, value)
      if (!done.ok) return reply.code(403).send({ error: done.error })
    } catch {
      return reply.code(500).send({ error: "save_failed" })
    }
    changed?.(body.id)
    return reply.send(service.view())
  })
}
