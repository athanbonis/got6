import type { FastifyInstance, FastifyReply } from "fastify"
import { isRecord } from "../../shared/guards.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import type { EngineSnapshot } from "../engine/engine.js"
import { stringParam } from "../core/requestParams.js"
import type { GroupEdit, GroupError, GroupResult, SpaceGroups } from "./spaceGroups.js"

export interface GroupDeps {
  groups: SpaceGroups
  poller: { current(): EngineSnapshot | null }
  withFreshSnapshot: WithFreshSnapshot
}

const GROUP_BODY_LIMIT = 4 * 1024
const STATUS: Record<GroupError, number> = { not_found: 404, bad_name: 400, name_taken: 409, too_many: 409, bad_emoji: 400 }

type GroupPatch = { edit: GroupEdit } | { collapsed: boolean } | { move: -1 | 1 } | { before: string | null }
type SpacePlace = { groupId: string | null; before: string | null }

function idOrNull(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && value.length > 0)
}

const EDIT_KEYS = ["name", "emoji"]

// Exactly one change per request; a name and an emoji together count as one edit.
function patchOf(body: unknown): GroupPatch | null {
  if (!isRecord(body)) return null
  const keys = Object.keys(body)
  if (keys.length > 0 && keys.every((key) => EDIT_KEYS.includes(key))) return { edit: { name: body.name, emoji: body.emoji } }
  if (keys.length !== 1) return null
  if (typeof body.collapsed === "boolean") return { collapsed: body.collapsed }
  if (body.move === "up") return { move: -1 }
  if (body.move === "down") return { move: 1 }
  if ("before" in body && idOrNull(body.before)) return { before: body.before }
  return null
}

function placeOf(body: unknown): SpacePlace | null {
  if (!isRecord(body) || Object.keys(body).length !== 2) return null
  const { groupId, before } = body
  return idOrNull(groupId) && idOrNull(before) ? { groupId, before } : null
}

// Sidebar sections; the engine is never asked to change anything here.
export function registerGroupRoutes(app: FastifyInstance, deps: GroupDeps): void {
  const { groups, poller, withFreshSnapshot } = deps

  // Spaces closed elsewhere are dropped on the next change.
  const run = async <T>(reply: FastifyReply, change: () => Promise<GroupResult<T>>, okCode: number): Promise<FastifyReply> => {
    let result: GroupResult<T>
    try {
      const spaces = poller.current()?.spaces
      if (spaces) await groups.prune(spaces)
      result = await change()
    } catch {
      return reply.code(500).send({ error: "save_failed" })
    }
    if (!result.ok) return reply.code(STATUS[result.error]).send({ error: result.error })
    const { ok: _ok, ...rest } = result
    return okCode === 204 ? reply.code(204).send() : reply.code(okCode).send(rest)
  }

  app.post("/api/groups", { bodyLimit: GROUP_BODY_LIMIT }, async (request, reply) =>
    run(reply, () => (isRecord(request.body) ? groups.create(request.body.name, request.body.emoji ?? "") : groups.create(undefined)), 201),
  )

  app.patch("/api/groups/:groupId", { bodyLimit: GROUP_BODY_LIMIT }, async (request, reply) => {
    const id = stringParam(request, "groupId")
    const patch = patchOf(request.body)
    if (patch === null) return reply.code(400).send({ error: "bad_body" })
    if ("edit" in patch) return run(reply, () => groups.edit(id, patch.edit), 204)
    if ("collapsed" in patch) return run(reply, () => groups.collapse(id, patch.collapsed), 204)
    if ("move" in patch) return run(reply, () => groups.move(id, patch.move), 204)
    return run(reply, () => groups.placeGroup(id, patch.before), 204)
  })

  app.delete("/api/groups/:groupId", async (request, reply) => run(reply, () => groups.remove(stringParam(request, "groupId")), 204))

  // The fresh snapshot says which space the id names now, so the entry carries its current label.
  app.put("/api/spaces/:workspaceId/group", { bodyLimit: GROUP_BODY_LIMIT }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      const groupId = isRecord(request.body) ? request.body.groupId : undefined
      if (groupId !== null && typeof groupId !== "string") return reply.code(400).send({ error: "bad_body" })
      return run(reply, () => groups.assign(space, groupId, fresh.spaces), 204)
    }),
  )

  // Drag and drop: the section and the open space it goes before, or last.
  app.put("/api/spaces/:workspaceId/place", { bodyLimit: GROUP_BODY_LIMIT }, async (request, reply) => {
    const place = placeOf(request.body)
    if (place === null) return reply.code(400).send({ error: "bad_body" })
    return withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      return run(reply, () => groups.place(space, place.groupId, place.before, fresh.spaces), 204)
    })
  })
}
