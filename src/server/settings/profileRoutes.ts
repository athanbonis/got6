import type { FastifyInstance } from "fastify"
import { isAvatarChoice } from "../../shared/avatars.js"
import { checkDisplayName } from "../../shared/displayName.js"
import { isRecord } from "../../shared/guards.js"
import type { Profile } from "./profile.js"

const PROFILE_BODY_LIMIT = 4096

export function registerProfileRoutes(app: FastifyInstance, deps: { profile: Profile }): void {
  const { profile } = deps

  // Display only: the name is never put into anything sent to an agent.
  app.put("/api/profile", { bodyLimit: PROFILE_BODY_LIMIT }, async (request, reply) => {
    const raw = isRecord(request.body) ? request.body.displayName : undefined
    if (raw === "") {
      await profile.setDisplayName(null)
      return reply.code(204).send()
    }
    const name = typeof raw === "string" ? checkDisplayName(raw) : null
    if (name === null) return reply.code(400).send({ error: "bad_name" })
    await profile.setDisplayName(name)
    return reply.code(204).send()
  })

  // null goes back to my initials.
  app.put("/api/profile/avatar", { bodyLimit: PROFILE_BODY_LIMIT }, async (request, reply) => {
    const avatar = isRecord(request.body) ? request.body.avatar : undefined
    if (avatar !== null && !isAvatarChoice(avatar)) return reply.code(400).send({ error: "bad_avatar" })
    await profile.setAvatar(avatar)
    return reply.code(204).send()
  })
}
