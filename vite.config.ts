import { existsSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"

const repo = fileURLToPath(new URL(".", import.meta.url))

// Voice input runs the speech model with onnxruntime-web. Its two runtime files are served from /ort/ by this
// app, so the page never loads code from a CDN. The folder sits next to transformers.js (pnpm) or in node_modules.
const ORT_FILES = ["ort-wasm-simd-threaded.asyncify.mjs", "ort-wasm-simd-threaded.asyncify.wasm"]

function ortFolder(): string | null {
  const transformers = join(repo, "node_modules", "@huggingface", "transformers")
  if (!existsSync(transformers)) return null
  const candidates = [join(realpathSync(transformers), "..", "..", "onnxruntime-web", "dist"), join(repo, "node_modules", "onnxruntime-web", "dist")]
  return candidates.find((folder) => ORT_FILES.every((file) => existsSync(join(folder, file)))) ?? null
}

function ortAssets(): Plugin {
  return {
    name: "got6-ort-assets",
    configureServer(server) {
      server.middlewares.use("/ort", (request, response, next) => {
        const folder = ortFolder()
        const name = (request.url ?? "").split("?")[0].replace(/^\//, "")
        if (folder === null || !ORT_FILES.includes(name)) return next()
        response.setHeader("content-type", name.endsWith(".wasm") ? "application/wasm" : "text/javascript")
        response.end(readFileSync(join(folder, name)))
      })
    },
    generateBundle() {
      const folder = ortFolder()
      if (folder === null) this.error("Voice input: the onnxruntime-web files were not found. Run pnpm install.")
      for (const name of ORT_FILES) this.emitFile({ type: "asset", fileName: `ort/${name}`, source: readFileSync(join(folder, name)) })
    },
    // onnxruntime-web also bundles its own hashed copy of the runtime as a fallback. voiceWorker.ts always points it
    // at /ort/, so that copy is never loaded; it only doubled the package size.
    writeBundle(options) {
      const assets = join(options.dir ?? `${repo}dist/web`, "assets")
      if (!existsSync(assets)) return
      for (const name of readdirSync(assets)) if (/^ort-wasm-simd-threaded\.asyncify-[\w-]+\.(wasm|mjs)$/.test(name)) rmSync(join(assets, name))
    },
  }
}

export default defineConfig({
  root: `${repo}web`,
  plugins: [react(), ortAssets()],
  // Browsers with native light-dark(): older targets make the CSS step rewrite it to follow the OS setting only,
  // so a theme's inline color-scheme (gallery and custom themes) would be ignored.
  build: { outDir: `${repo}dist/web`, emptyOutDir: true, cssTarget: ["chrome123", "edge123", "firefox120", "safari17.5"] },
  worker: { format: "es" },
})
