import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import type { Socket } from "node:net"
import { bindAddress, deviceOrigin, type DeviceOrigin, type ListenTarget } from "./deviceHost.js"
import { addressKind, isAllowedAddress } from "./privateAddress.js"

// The second listener for devices: same app, its own server. A request is a device request when its socket was
// accepted by this server; never decided by Host or remote address (internal calls and local proxies look like loopback).
// Address mode binds one private address. Tailscale Serve mode binds 127.0.0.1 only, behind `tailscale serve`.

export type Handler = (req: IncomingMessage, res: ServerResponse) => void

export interface DeviceListener {
  isDevice(req: IncomingMessage): boolean
  // The Host values and Origin a device request must carry; null when not listening.
  expected(): DeviceOrigin | null
  // For the log: "192.168.1.5:4517" or the Tailscale name; null when not listening.
  host(): string | null
  listening(): { address: string; port: number } | null
  // What it listens for now, as asked; null when not listening.
  target(): ListenTarget | null
  start(target: ListenTarget): Promise<{ ok: true } | { ok: false; error: string }>
  stop(): Promise<void>
}

export interface DeviceListenerOptions {
  // Tests only: lets address mode use loopback. Every address at once is refused whatever this says.
  allowAddress?: (address: string) => boolean
}

export function createDeviceListener(handler: () => Handler, options: DeviceListenerOptions = {}): DeviceListener {
  const allowed = options.allowAddress ?? isAllowedAddress
  const sockets = new WeakSet<Socket>()
  let server: Server | null = null
  let bound: { address: string; port: number } | null = null
  let asked: ListenTarget | null = null
  const stop = async (): Promise<void> => {
    const old = server
    server = null
    bound = null
    asked = null
    if (old === null) return
    await new Promise<void>((resolve) => {
      old.close(() => resolve())
      old.closeAllConnections()
    })
  }
  return {
    isDevice: (req) => sockets.has(req.socket),
    expected: () => (bound === null || asked === null ? null : deviceOrigin(asked, bound.port)),
    host: () => (bound === null || asked === null ? null : (deviceOrigin(asked, bound.port)?.name ?? null)),
    listening: () => (bound === null ? null : { ...bound }),
    target: () => (asked === null ? null : { ...asked }),
    async start(target) {
      const address = bindAddress(target)
      // Never every address at once, whatever the caller checked. Loopback only behind Tailscale Serve.
      const kind = addressKind(address)
      if (kind === "wildcard" || kind === "invalid") return { ok: false, error: "bad_address" }
      if (target.mode === "address" && !allowed(address)) return { ok: false, error: "bad_address" }
      if (target.mode === "tailscale-serve" && kind !== "loopback") return { ok: false, error: "bad_address" }
      if (deviceOrigin(target, target.port) === null) return { ok: false, error: "bad_host_name" }
      await stop()
      const next = createServer((req, res) => handler()(req, res))
      next.on("connection", (socket: Socket) => sockets.add(socket))
      try {
        await new Promise<void>((resolve, reject) => {
          next.once("error", reject)
          next.listen({ host: address, port: target.port, exclusive: true }, () => {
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
      bound = { address, port: typeof actual === "object" && actual !== null ? actual.port : target.port }
      asked = { ...target }
      return { ok: true }
    },
    stop,
  }
}

// Whether a port on 127.0.0.1 is free now: bind it and let go.
export function loopbackPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer()
    probe.once("error", () => resolve(false))
    probe.listen({ host: "127.0.0.1", port, exclusive: true }, () => probe.close(() => resolve(true)))
  })
}
