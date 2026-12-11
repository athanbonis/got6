import Fastify from "fastify"
import { expect, test } from "vitest"
import { memoryPeopleFiles, openPeople } from "../../src/server/lead/people.js"
import type { PersonInput } from "../../src/shared/people.js"
import { registerPeopleRoutes, type PeopleRouteDeps } from "../../src/server/lead/peopleRoutes.js"

const LEAD: PersonInput = { name: "Got6", role: "lead", avatar: null, spaces: [], mode: "ask" }

async function view(leadOf: PeopleRouteDeps["leadOf"]) {
  const people = await openPeople(memoryPeopleFiles())
  const added = await people.add(LEAD)
  if (!added.ok) throw new Error("add failed")
  await people.addJob({ paneId: "p-lead", personId: added.person.id, workspaceId: "desk", access: "edit", mode: "ask", at: 1 })
  const app = Fastify()
  const unused = () => {
    throw new Error("not used")
  }
  registerPeopleRoutes(app, { people, withFreshSnapshot: unused, isIdle: unused, send: unused, now: () => 1, leadOf } as unknown as PeopleRouteDeps)
  const body = (await app.inject({ method: "GET", url: "/api/people" })).json()
  await app.close()
  return { body, id: added.person.id }
}

test("the People view names the lead's person and its mode from Settings", async () => {
  const { body, id } = await view(() => ({ paneId: "p-lead", mode: "auto" }))
  expect(body.lead).toEqual({ personId: id, mode: "auto" })
  // The saved job mode stays as it was; Settings decides.
  expect(body.people[0].mode).toBe("ask")
})

test("no lead entry when the lead has no job or there is no lead", async () => {
  expect((await view(() => ({ paneId: "p-other", mode: "auto" }))).body.lead).toBeUndefined()
  expect((await view(() => ({ paneId: null, mode: "auto" }))).body.lead).toBeUndefined()
  expect((await view(undefined)).body.lead).toBeUndefined()
})
