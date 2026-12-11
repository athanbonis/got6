import type { FastifyInstance, FastifyReply } from "fastify"
import { isRecord } from "../../shared/guards.js"
import { checkInput, MAX_FIELD, type BugReports, type FileResult, type ReportInput } from "./bugReport.js"
import { fromLead } from "../leadHeader.js"

const BODY_LIMIT = 8 * MAX_FIELD + 1024

const STATUS: Record<Exclude<FileResult, { ok: true }>["error"], number> = { no_gh: 409, not_signed_in: 409, limit: 429, failed: 502 }

function readInput(body: unknown): ReportInput | null {
  if (!isRecord(body) || typeof body.what !== "string") return null
  const expected = body.expected === undefined ? "" : body.expected
  return typeof expected === "string" ? { what: body.what, expected } : null
}

// Report a bug: owner only, never the lead's own calls (its path is a Decision card).
// The server builds the report itself, so what is filed is always redacted, whatever the page sent.
export function registerBugReportRoutes(app: FastifyInstance, reports: BugReports): void {
  const own = (request: Parameters<typeof fromLead>[0], reply: FastifyReply): ReportInput | null => {
    if (fromLead(request)) {
      void reply.code(403).send({ error: "forbidden" })
      return null
    }
    const input = readInput(request.body)
    if (input === null || checkInput(input) !== null) {
      void reply.code(400).send({ error: "bad_report" })
      return null
    }
    return input
  }

  app.get("/api/bug-report", async () => ({ repo: reports.repo() }))

  app.post("/api/bug-report/preview", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const input = own(request, reply)
    if (input === null) return reply
    return { ...(await reports.preview(input)), repo: reports.repo() }
  })

  app.post("/api/bug-report/file", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const input = own(request, reply)
    if (input === null) return reply
    const result = await reports.file(input)
    if (result.ok) return { url: result.url, repo: result.repo }
    return reply.code(STATUS[result.error]).send({ error: result.error, message: result.message })
  })

  // A lead draft, for its Decision card to show before the owner confirms.
  app.get("/api/bug-report/drafts/:id", async (request, reply) => {
    const id = isRecord(request.params) && typeof request.params.id === "string" ? request.params.id : ""
    const draft = reports.draftOf(id)
    return draft === null ? reply.code(404).send({ error: "not_found" }) : { title: draft.report.title, body: draft.report.body, repo: draft.repo }
  })
}
