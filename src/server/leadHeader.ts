import type { FastifyRequest } from "fastify"

// Set only on the lead's calls into the owner's routes (app.ts ownRoute). It only adds refusals, never lifts one,
// so a page that sends it gains nothing.
export const LEAD_HEADER = "x-got6-lead"

export function fromLead(request: FastifyRequest): boolean {
  return request.headers[LEAD_HEADER] === "1"
}

// "Mine" agents are never changed by the lead; checked on the route's own fresh snapshot.
export const MINE_BODY = { error: "mine" } as const
