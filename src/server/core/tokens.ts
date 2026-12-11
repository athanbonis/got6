import { timingSafeEqual } from "node:crypto"
import type { FastifyRequest } from "fastify"

export function safeEqual(given: string, expected: string): boolean {
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

export function hasHookToken(request: FastifyRequest, hookToken: string): boolean {
  const token = request.headers["x-hook-token"]
  return typeof token === "string" && safeEqual(token, hookToken)
}
