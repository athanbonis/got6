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

// Lato as the app uses it (same stack, bundled, no network): the two weights the kit uses go in as data
// URLs, so the page gets the same font in the app, the preview server, the check and on a phone.
const LATO_WEIGHTS = [400, 700] as const
let latoFaces: Promise<string> | undefined

function latoFontFaces(): Promise<string> {
  latoFaces ??= Promise.all(
    LATO_WEIGHTS.map(async (weight) => {
      const data = (await readFile(`${ASSETS}fonts/lato-latin-${weight}-normal.woff2`)).toString("base64")
      return `@font-face{font-family:Lato;font-style:normal;font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${data}) format("woff2")}`
    }),
  ).then((faces) => `${faces.join("\n")}\n`)
  return latoFaces
}

export async function readKitCss(): Promise<string> {
  const [faces, css] = await Promise.all([latoFontFaces(), readFile(`${ASSETS}kit.css`, "utf8")])
  return faces + css
}

export async function readKitTemplate(name: KitTemplate): Promise<string> {
  return readFile(`${ASSETS}templates/${name}.html`, "utf8")
}
