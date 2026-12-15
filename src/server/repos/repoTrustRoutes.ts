import type { FastifyInstance } from "fastify"
import { isRecord } from "../../shared/guards.js"
import { checkOwnerName, sameOwner } from "../../shared/repoSpec.js"
import type { EngineSnapshot, EngineSpace } from "../engine/engine.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import { fromLead } from "../core/leadHeader.js"
import { ownerOfSource } from "./repoTrustPolicy.js"
import { stringParam } from "../core/requestParams.js"
import type { SpaceHomes } from "../spaces/spaceHomes.js"
import type { TrustedOrgs } from "./trustedOrgs.js"

export interface RepoTrustRouteDeps {
  poller: { current(): EngineSnapshot | null }
  withFreshSnapshot: WithFreshSnapshot
  spaceHomes: Pick<SpaceHomes, "trusted" | "setTrusted" | "source">
  // The trusted org list; without it there are no org routes and no org on a space.
  orgs?: TrustedOrgs
}

const BODY_LIMIT = 1024

// A space's "Trust this repo's agent settings" switch, from its Settings tab. Trusting gives a repo's own hooks and MCP
// servers the owner's power, so only the owner's page sets it: never the lead (its calls carry the lead header), and
// agents' hook tokens don't reach these routes (sessionGate.ts). A change applies from each agent's next run.
export function registerRepoTrustRoutes(app: FastifyInstance, deps: RepoTrustRouteDeps): void {
  const { poller, withFreshSnapshot, spaceHomes, orgs } = deps

  // The space's GitHub owner, only from the source Got6 recorded when it cloned the folder: never the folder's current
  // remote (an agent there can change it) nor the page. No source, no org: such a space is trusted only by itself.
  const ownerOf = (space: EngineSpace): string | null => ownerOfSource(spaceHomes.source(space))
  // The other untrusted spaces "Trust everything from <org>" would trust too.
  const orgSpaces = (spaces: readonly EngineSpace[], space: EngineSpace, org: string): EngineSpace[] =>
    spaces.filter((other) => {
      const owner = other.id === space.id || spaceHomes.trusted(other) ? null : ownerOf(other)
      return owner !== null && sameOwner(owner, org)
    })

  app.get("/api/spaces/:workspaceId/repo-trust", async (request, reply) => {
    const spaces = poller.current()?.spaces ?? []
    const space = spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
    if (!space) return reply.code(404).send({ error: "not_found" })
    const on = spaceHomes.trusted(space)
    if (orgs === undefined) return reply.send({ on })
    const org = ownerOf(space)
    return reply.send({ on, org, also: org === null ? [] : orgSpaces(spaces, space, org).map((other) => other.label) })
  })

  app.put("/api/spaces/:workspaceId/repo-trust", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    return withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      const on = isRecord(request.body) ? request.body.on : undefined
      if (typeof on !== "boolean") return reply.code(400).send({ error: "bad_value" })
      try {
        await spaceHomes.setTrusted(space, on)
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
      return reply.code(204).send()
    })
  })

  if (orgs === undefined) return

  // "Trust everything from <org>": the org goes on the list, and this space and the org's other untrusted spaces are trusted.
  app.post("/api/spaces/:workspaceId/trust-org", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    return withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      const org = ownerOf(space)
      if (org === null) return reply.code(409).send({ error: "no_org" })
      try {
        const added = await orgs.add(org)
        if (added === "full" || added === "bad") return reply.code(409).send({ error: added === "full" ? "list_full" : "no_org" })
        const others = orgSpaces(fresh.spaces, space, org)
        await spaceHomes.setTrusted(space, true)
        for (const other of others) await spaceHomes.setTrusted(other, true)
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
      return reply.send({ org })
    })
  })

  app.get("/api/trusted-orgs", async () => ({ orgs: orgs.list() }))

  // Removing an org only stops new clones from it starting trusted; spaces already trusted keep their switch.
  app.delete("/api/trusted-orgs/:org", async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const org = checkOwnerName(stringParam(request, "org"))
    if (org === null) return reply.code(400).send({ error: "bad_org" })
    try {
      return (await orgs.remove(org)) ? reply.code(204).send() : reply.code(404).send({ error: "not_found" })
    } catch {
      return reply.code(500).send({ error: "save_failed" })
    }
  })
}
