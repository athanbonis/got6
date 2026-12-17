import { readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"

// The artifact design kit: one stylesheet and three page templates (report, compare, plan). Agents link
// /kit/kit.css instead of copying it. The files sit in src/server/kit/assets/ and ship in the package
// ("files" in package.json); the folder is found from the package root, which is three levels up from
// both src/server/kit/ and dist/server/kit/.

export const KIT_CSS_PATH = "/kit/kit.css"
export const KIT_TEMPLATE_PREFIX = "/kit/templates/"
// The template route as Fastify matches it; ":file" is "<name>.html".
export const KIT_TEMPLATE_ROUTE = "/kit/templates/:file"
export const KIT_TEMPLATES = ["report", "compare", "plan"] as const
export type KitTemplate = (typeof KIT_TEMPLATES)[number]

const ASSETS = fileURLToPath(new URL("../../../src/server/kit/assets/", import.meta.url))

export function isKitRoute(route: string | undefined): boolean {
  return route === KIT_CSS_PATH || route === KIT_TEMPLATE_ROUTE
}

export function kitTemplatePath(name: KitTemplate): string {
  return `${KIT_TEMPLATE_PREFIX}${name}.html`
}

export function isKitTemplate(name: string): name is KitTemplate {
  return (KIT_TEMPLATES as readonly string[]).includes(name)
}

// The templates folder on disk: what agents are told to copy from.
export function kitTemplatesDir(): string {
  return `${ASSETS}templates`
}

export async function readKitCss(): Promise<string> {
  return readFile(`${ASSETS}kit.css`, "utf8")
}

export async function readKitTemplate(name: KitTemplate): Promise<string> {
  return readFile(`${ASSETS}templates/${name}.html`, "utf8")
}
