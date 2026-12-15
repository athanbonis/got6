import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import type { DeviceScope } from "../../shared/phone.js"
import { isServeHostName, type PhoneMode } from "../../shared/phoneServe.js"
import { writeAtomically } from "../core/folders.js"

// Phone access: the setting, paired devices and their log, in phone-access.json in the data folder.
// Device tokens are kept only as SHA-256 hashes; codes and tokens are never logged.

// A session ends after this long without use, and in any case this long after pairing.
// Lead only: 4 hours idle, 7 days at most. Full access: 7 days idle, 30 days at most.
export const DEVICE_IDLE_MS = 4 * 60 * 60_000
export const DEVICE_MAX_AGE_MS = 7 * 24 * 60 * 60_000
export const FULL_IDLE_MS = 7 * 24 * 60 * 60_000
export const FULL_MAX_AGE_MS = 30 * 24 * 60 * 60_000

export function sessionLimits(scope: DeviceScope): { idleMs: number; maxAgeMs: number } {
  return scope === "full" ? { idleMs: FULL_IDLE_MS, maxAgeMs: FULL_MAX_AGE_MS } : { idleMs: DEVICE_IDLE_MS, maxAgeMs: DEVICE_MAX_AGE_MS }
}

// When a device's session ends without further use.
export function sessionEndsAt(device: Pick<DeviceView, "lastSeen" | "pairedAt" | "scope">): number {
  const { idleMs, maxAgeMs } = sessionLimits(device.scope)
  return Math.min(device.lastSeen + idleMs, device.pairedAt + maxAgeMs)
}

export function scopeLabel(scope: DeviceScope): string {
  return scope === "full" ? "Full access" : "Lead only"
}
// last-seen is exact in memory; written at most this often, so a restart can only make a session look older.
const SEEN_WRITE_MS = 60_000
const LOG_KEEP = 50
const MAX_NAME = 40
export const FILE_NAME = "phone-access.json"

export interface PhoneConfig {
  on: boolean
  // address: one private address, plain HTTP. tailscale-serve: 127.0.0.1 behind `tailscale serve`, HTTPS on hostName.
  mode: PhoneMode
  address: string | null
  // The adapter the address was on; at start the listener comes back only on the same one.
  adapter: string | null
  // Tailscale Serve mode: the PC's tailnet name ("studio-pc.tail4c2e.ts.net") and the fixed local port.
  hostName: string | null
  port: number | null
}

// A config from the file or a caller. An older file (no mode) reads as address mode.
export function cleanConfig(value: Record<string, unknown>): PhoneConfig {
  const port = value.port
  return {
    on: value.on === true,
    mode: value.mode === "tailscale-serve" ? "tailscale-serve" : "address",
    address: typeof value.address === "string" ? value.address : null,
    adapter: typeof value.adapter === "string" ? value.adapter : null,
    hostName: isServeHostName(value.hostName) ? value.hostName : null,
    port: typeof port === "number" && Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null,
  }
}

export interface DeviceView {
  id: string
  name: string
  pairedAt: number
  lastSeen: number
  lastIp: string
  scope: DeviceScope
}

interface DeviceRecord extends DeviceView {
  tokenHash: string
}

export interface PhoneLogEntry {
  at: number
  text: string
}

export interface PhoneStore {
  config(): PhoneConfig
  setConfig(config: PhoneConfig): Promise<void>
  // A new device and its token; the token is returned once and only its hash is kept.
  add(name: string, ip: string, scope: DeviceScope): Promise<{ device: DeviceView; token: string }>
  // The device for this token while its session lasts; an ended one is removed and logged.
  check(token: string): DeviceView | null
  // An allowed request: last-seen moves on.
  touch(id: string, ip: string): void
  remove(id: string): Promise<DeviceView | null>
  // Saved and logged; null when there is no such device.
  setScope(id: string, scope: DeviceScope): Promise<DeviceView | null>
  removeAll(): Promise<number>
  devices(): DeviceView[]
  log(text: string): void
  logs(): PhoneLogEntry[]
  // Every write so far is done.
  settled(): Promise<void>
}

export function cleanDeviceName(value: unknown): string {
  const text = typeof value === "string" ? value.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NAME) : ""
  return text === "" ? "Phone" : text
}

function hashOf(token: string): string {
  return createHash("sha256").update(token).digest("hex")
}

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, "hex")
  const y = Buffer.from(b, "hex")
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y)
}

function parseDevice(value: unknown): DeviceRecord | null {
  if (!isRecord(value)) return null
  const { id, name, tokenHash, pairedAt, lastSeen, lastIp, scope } = value
  if (typeof id !== "string" || typeof tokenHash !== "string" || !/^[0-9a-f]{64}$/.test(tokenHash)) return null
  if (typeof pairedAt !== "number" || typeof lastSeen !== "number") return null
  return { id, name: cleanDeviceName(name), tokenHash, pairedAt, lastSeen, lastIp: typeof lastIp === "string" ? lastIp : "", scope: scope === "full" ? "full" : "lead" }
}

function parseFile(text: string | null): { config: PhoneConfig; devices: DeviceRecord[]; log: PhoneLogEntry[] } {
  let raw: unknown = null
  try {
    raw = text === null ? null : JSON.parse(text)
  } catch {
    raw = null
  }
  const body = isRecord(raw) ? raw : {}
  const devices = Array.isArray(body.devices) ? body.devices.flatMap((device) => parseDevice(device) ?? []) : []
  const log = Array.isArray(body.log) ? body.log.flatMap((entry) => (isRecord(entry) && typeof entry.at === "number" && typeof entry.text === "string" ? [{ at: entry.at, text: entry.text }] : [])) : []
  return { config: cleanConfig(body), devices, log: log.slice(-LOG_KEEP) }
}

function view(device: DeviceRecord): DeviceView {
  return { id: device.id, name: device.name, pairedAt: device.pairedAt, lastSeen: device.lastSeen, lastIp: device.lastIp, scope: device.scope }
}

export interface PhoneStoreDeps {
  // null: memory only (tests).
  file: string | null
  initial?: string | null
  now?: () => number
  // Each log line also goes here (the process log).
  print?: (text: string) => void
}

export function createPhoneStore(deps: PhoneStoreDeps): PhoneStore {
  const now = deps.now ?? Date.now
  const parsed = parseFile(deps.initial ?? null)
  let config = parsed.config
  let devices = parsed.devices
  let log = parsed.log
  let lastSeenWrite = 0
  let writes: Promise<void> = Promise.resolve()
  const save = (): Promise<void> => {
    const file = deps.file
    if (file === null) return Promise.resolve()
    const text = JSON.stringify({ ...config, devices, log }, null, 2)
    writes = writes.then(() => writeAtomically(file, text)).catch(() => undefined)
    return writes
  }
  const addLog = (text: string): void => {
    log = [...log, { at: now(), text }].slice(-LOG_KEEP)
    deps.print?.(text)
  }
  // A clock that went back past pairing or last use ends the session too: its age can't be trusted then.
  const ended = (device: DeviceRecord): boolean => {
    const time = now()
    const { idleMs, maxAgeMs } = sessionLimits(device.scope)
    return time < device.pairedAt || time < device.lastSeen || time - device.lastSeen >= idleMs || time - device.pairedAt >= maxAgeMs
  }
  const prune = (): void => {
    const gone = devices.filter(ended)
    if (gone.length === 0) return
    devices = devices.filter((device) => !ended(device))
    for (const device of gone) addLog(`session ended for "${device.name}"; pair again to use it`)
    void save()
  }
  return {
    config: () => ({ ...config }),
    async setConfig(next) {
      config = cleanConfig({ ...next })
      await save()
    },
    async add(name, ip, scope) {
      const token = randomBytes(32).toString("base64url")
      const time = now()
      const device: DeviceRecord = { id: randomUUID(), name: cleanDeviceName(name), tokenHash: hashOf(token), pairedAt: time, lastSeen: time, lastIp: ip, scope: scope === "full" ? "full" : "lead" }
      devices = [...devices, device]
      addLog(`"${device.name}" joined with ${scopeLabel(device.scope)}`)
      await save()
      return { device: view(device), token }
    },
    check(token) {
      prune()
      if (token === "") return null
      const hash = hashOf(token)
      let found: DeviceRecord | null = null
      for (const device of devices) if (sameHash(device.tokenHash, hash)) found = device
      return found === null ? null : view(found)
    },
    touch(id, ip) {
      const device = devices.find((candidate) => candidate.id === id)
      if (device === undefined) return
      device.lastSeen = now()
      device.lastIp = ip
      if (now() - lastSeenWrite < SEEN_WRITE_MS) return
      lastSeenWrite = now()
      void save()
    },
    async remove(id) {
      const device = devices.find((candidate) => candidate.id === id)
      if (device === undefined) return null
      devices = devices.filter((candidate) => candidate !== device)
      addLog(`removed "${device.name}" (${scopeLabel(device.scope)})`)
      await save()
      return view(device)
    },
    async setScope(id, scope) {
      prune()
      const device = devices.find((candidate) => candidate.id === id)
      if (device === undefined) return null
      if (device.scope !== scope) {
        device.scope = scope
        addLog(`"${device.name}" access changed to ${scopeLabel(scope)}`)
      }
      await save()
      return view(device)
    },
    async removeAll() {
      const count = devices.length
      devices = []
      if (count > 0) addLog(`removed all devices (${count})`)
      await save()
      return count
    },
    devices() {
      prune()
      return devices.map(view)
    },
    log(text) {
      addLog(text)
      void save()
    },
    logs: () => log.slice(),
    settled: () => writes,
  }
}

export async function openPhoneStore(dir: string, print?: (text: string) => void): Promise<PhoneStore> {
  const file = path.join(dir, FILE_NAME)
  const initial = await readFile(file, "utf8").catch(() => null)
  return createPhoneStore({ file, initial, print })
}
