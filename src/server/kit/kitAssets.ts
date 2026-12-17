import { readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"

// The shared design kit that agents link from their pages; the app serves it and the visual check answers requests for it.
export const KIT_CSS_PATH = "/kit/kit.css"

export function readKitCss(): Promise<string> {
  return readFile(fileURLToPath(new URL("./kit.css", import.meta.url)), "utf8")
}
