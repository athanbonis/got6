import type { FastifyInstance } from "fastify"
import { IMAGE_MIME, MAX_ATTACHMENT_BYTES, fileKindOf, imageKindOf, isImageKind } from "../../shared/imageId.js"
import type { ImageStore } from "./images.js"
import { stringParam } from "../core/requestParams.js"

const UPLOAD_TYPE = "application/octet-stream"

// Upload and fetch of attached images; the app's onRequest hook keeps both behind the session.
export function registerImageRoutes(app: FastifyInstance, images: ImageStore): void {
  // A scope of its own, so the raw-bytes parser and the larger body limit reach this route only.
  app.register(async (scope) => {
    scope.addContentTypeParser(UPLOAD_TYPE, { parseAs: "buffer", bodyLimit: MAX_ATTACHMENT_BYTES }, (_request, body, done) => done(null, body))

    // Fastify's own "too large" closes the connection while the file is still arriving, and Windows then drops the answer.
    // Answered here, the connection stays open and Node throws the rest of the body away.
    scope.addHook("onRequest", async (request, reply) => {
      if (Number(request.headers["content-length"]) > MAX_ATTACHMENT_BYTES) return reply.code(413).send({ error: "too_large", limit: MAX_ATTACHMENT_BYTES })
    })

    scope.post("/api/images", { bodyLimit: MAX_ATTACHMENT_BYTES }, async (request, reply) => {
      const body = request.body
      // ?as=html|pdf|txt|md|json|csv: a file instead of a picture; its bytes are checked against that kind.
      // Any file name the client has is ignored; the id is random.
      const as = (request.query as Record<string, unknown> | null)?.as
      const fileKind = as === undefined ? undefined : fileKindOf(as)
      if (fileKind === null) return reply.code(400).send({ error: "not_an_image" })
      if (!Buffer.isBuffer(body) || body.length === 0) return reply.code(400).send({ error: "not_an_image" })
      const saved = await images.save(body, fileKind)
      if (!saved.ok) return reply.code(saved.error === "too_large" ? 413 : 415).send(saved.error === "too_large" ? { error: saved.error, limit: MAX_ATTACHMENT_BYTES } : { error: saved.error })
      return reply.code(201).send({ id: saved.id })
    })
  })

  app.get("/api/images/:id", async (request, reply) => {
    const id = stringParam(request, "id")
    const kind = imageKindOf(id)
    if (kind === null) return reply.code(400).send({ error: "bad_id" })
    // HTML is active content: never served from the app's own origin. The owner opens it in the sandboxed preview.
    if (kind === "html") return reply.code(415).send({ error: "not_viewable" })
    const bytes = await images.read(id)
    if (bytes === null) return reply.code(404).send({ error: "not_found" })
    const cache = "private, max-age=31536000, immutable"
    // A PDF is checked for its "%PDF-" start and served as that type, inline for the browser's viewer. No CSP on it:
    // Chrome's viewer is a plugin page that a "default-src 'none'" header can stop from loading.
    if (kind === "pdf") {
      return reply.headers({ "content-type": "application/pdf", "content-disposition": "inline", "x-content-type-options": "nosniff", "cache-control": cache }).send(bytes)
    }
    // Text is always plain text (never html, whatever its content) and sandboxed with nothing allowed to load.
    if (!isImageKind(kind)) {
      return reply
        .headers({ "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff", "content-security-policy": "sandbox; default-src 'none'", "cache-control": cache })
        .send(bytes)
    }
    return reply
      .headers({ "content-type": IMAGE_MIME[kind], "x-content-type-options": "nosniff", "cache-control": cache })
      .send(bytes)
  })
}
