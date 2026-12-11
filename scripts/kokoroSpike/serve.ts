// Dev only (#20 phase 0): a Vite dev server for the Kokoro measurement page, with the spike files served from a
// folder outside the repo. Only exact SPIKE_FILES entries are served.
//   npx tsx scripts/kokoroSpike/serve.ts <folder> [--port 5199] [--isolated]
// Then open http://localhost:5199/dev/kokoro-spike.html . --isolated adds the COOP/COEP headers that let
// onnxruntime-web use several WASM threads; Got6's page does not send them, so the product runs one thread.
import { createReadStream, existsSync, statSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { createServer, type Plugin } from "vite"
import { spikeFileFor } from "./spikeFiles.js"

const repo = fileURLToPath(new URL("../..", import.meta.url))

function spikeFiles(root: string): Plugin {
  return {
    name: "got6-kokoro-spike-files",
    configureServer(server) {
      server.middlewares.use("/kokoro-spike", (request, response, next) => {
        const wanted = decodeURIComponent((request.url ?? "").split("?")[0].replace(/^\//, ""))
        const file = spikeFileFor(wanted)
        if (file === null) return next()
        const target = path.join(root, ...file.path.split("/"))
        if (!existsSync(target) || statSync(target).size !== file.size) return next()
        response.setHeader("content-type", file.path.endsWith(".json") ? "application/json" : "application/octet-stream")
        response.setHeader("content-length", String(file.size))
        createReadStream(target).pipe(response)
      })
    },
  }
}

export interface SpikeServer {
  url: string
  close(): Promise<void>
}

export async function startSpikeServer(folder: string, port: number, isolated: boolean): Promise<SpikeServer> {
  const server = await createServer({
    configFile: path.join(repo, "vite.config.ts"),
    plugins: [spikeFiles(path.resolve(folder))],
    server: { port, strictPort: true, headers: isolated ? { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" } : {} },
    logLevel: "warn",
  })
  await server.listen()
  return { url: `http://localhost:${port}/dev/kokoro-spike.html`, close: () => server.close() }
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const folder = args.find((arg) => !arg.startsWith("--"))
  if (folder === undefined) {
    console.error("Usage: npx tsx scripts/kokoroSpike/serve.ts <folder> [--port 5199] [--isolated]")
    process.exit(1)
  }
  const portAt = args.indexOf("--port")
  const server = await startSpikeServer(folder, portAt >= 0 ? Number(args[portAt + 1]) : 5199, args.includes("--isolated"))
  console.log(`Open ${server.url}`)
}
