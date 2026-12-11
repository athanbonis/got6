import type { FastifyRequest } from "fastify"
import { isRecord } from "../../shared/guards.js"

export function stringParam(request: FastifyRequest, name: string): string {
  const params = request.params
  const value = isRecord(params) ? params[name] : undefined
  return typeof value === "string" ? value : ""
}

// A query value: undefined when absent, null when present but not a usable string.
export function queryText(request: FastifyRequest, name: string, max: number): string | undefined | null {
  const value = isRecord(request.query) ? request.query[name] : undefined
  if (value === undefined) return undefined
  return typeof value === "string" && value !== "" && value.length <= max ? value : null
}

// A whole number in 1..max; the fallback when absent, null when malformed.
export function queryLimit(request: FastifyRequest, fallback: number, max: number): number | null {
  const raw = queryText(request, "limit", 4)
  if (raw === undefined) return fallback
  if (raw === null || !/^\d+$/.test(raw)) return null
  const limit = Number(raw)
  return limit >= 1 && limit <= max ? limit : null
}

export function stringField(body: unknown, key: string): string | null {
  const value = isRecord(body) ? body[key] : undefined
  return typeof value === "string" ? value : null
}
