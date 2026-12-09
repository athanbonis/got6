import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import type { Socket } from "node:net"
import { addressKind, hostFor } from "./privateAddress.js"

// The second listener for phones: same app, its own server. A request is a device request when its socket was
// accepted by this server; never decided by Host or remote address (internal calls and local proxies look like loopback).

export type Handler = (req: IncomingMessage, res: ServerResponse) => void

export interface DeviceListener {
  isDevice(req: IncomingMessage): boolean
  // The one Host a device request may carry ("192.168.1.5:4517"); null when not listening.
  host(): string | null
  listening(): { address: string; port: number } | null
  start(address: string, port: number): Promise<{ ok: true } | { ok: false; error: string }>
  stop(): Promise<void>
}

export function createDeviceListener(handler: () => Handler): DeviceListener {
  const sockets = new WeakSet<Socket>()
  let server: Server | null = null
  let bound: { address: string; port: number } | null = null
  const stop = async (): Promise<void> => {
    const old = server
    server = null
    bound = null
    if (old === null) return
    await new Promise<void>((resolve) => {
      old.close(() => resolve())
      old.closeAllConnections()
    })
  }
  return {
    isDevice: (req) => sockets.has(req.socket),
    host: () => (bound === null ? null : hostFor(bound.address, bound.port)),
    listening: () => (bound === null ? null : { ...bound }),
    async start(address, port) {
      // Never every address at once, whatever the caller checked.
      const kind = addressKind(address)
      if (kind === "wildcard" || kind === "invalid") return { ok: false, error: "bad_address" }
      await stop()
      const next = createServer((req, res) => handler()(req, res))
      next.on("connection", (socket: Socket) => sockets.add(socket))
      try {
        await new Promise<void>((resolve, reject) => {
          next.once("error", reject)
          next.listen({ host: address, port, exclusive: true }, () => {
            next.off("error", reject)
            resolve()
          })
        })
      } catch (error) {
        next.close()
        const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : ""
        return { ok: false, error: code === "EADDRNOTAVAIL" ? "not_here" : code === "EADDRINUSE" ? "in_use" : "listen_failed" }
      }
      const actual = next.address()
      server = next
      bound = { address, port: typeof actual === "object" && actual !== null ? actual.port : port }
      return { ok: true }
    },
    stop,
  }
}
