import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import Fastify from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { registerDesignPageRoute } from "../../src/server/previews/designPageRoutes.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "standup-design-route-"))
  await mkdir(path.join(dir, ".superpowers", "design"), { recursive: true })
  await writeFile(path.join(dir, ".superpowers", "design", "a.html"), "<p>a</p>")
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function get(id: string) {
  const app = Fastify()
  const snapshot: EngineSnapshot = { spaces: [{ id: "w1", label: "Garden" }], agents: [] }
  registerDesignPageRoute(app, { poller: { current: () => snapshot }, foldersOf: () => [dir] })
  const response = await app.inject({ method: "GET", url: `/api/spaces/${id}/design-pages` })
  await app.close()
  return response
}

test("lists the space's design pages", async () => {
  const response = await get("w1")
  expect(response.statusCode).toBe(200)
  expect(response.json().pages.map((page: { name: string }) => page.name)).toEqual(["a.html"])
})

test("an unknown space is 404", async () => {
  expect((await get("w9")).statusCode).toBe(404)
})
