import type { FastifyInstance } from "fastify"
import { profileIsEmpty } from "../../shared/ownerProfile.js"
import { fromLead } from "../core/leadHeader.js"
import type { OwnerProfileStore } from "./ownerProfileStore.js"

const BODY_LIMIT = 4096

// The owner's view of their profile. Changes are owner only: the lead has set_owner_profile.
export function registerOwnerProfileRoutes(app: FastifyInstance, store: OwnerProfileStore): void {
  const view = () => {
    const { profile, greetingSeen } = store.read()
    return { profile, greetingSeen, empty: profileIsEmpty(profile) }
  }

  app.get("/api/owner-profile", async () => view())

  app.put("/api/owner-profile", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const done = await store.update(request.body)
    return done.ok ? view() : reply.code(400).send({ error: done.error })
  })

  app.post("/api/owner-profile/greeting-seen", async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    await store.markGreetingSeen()
    return view()
  })
}
