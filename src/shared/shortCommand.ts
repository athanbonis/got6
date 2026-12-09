const RUNNERS = new Set(["node", "npx", "npm", "pnpm", "yarn", "bun", "deno", "python", "python3", "tsx", "ts-node", "uv", "uvx"])
const FILLER = new Set(["run", "exec", "dlx", "x", "start", "-m"])

// "vite" for "node C:\app\node_modules\vite\bin\vite.js --port 5173", "dev" for "npm run dev".
// Lives in shared: the web page names processes the same way.
export function shortCommand(command: string): string {
  const tokens = (command.match(/"[^"]*"|\S+/g) ?? []).map((token) => token.replace(/^"|"$/g, ""))
  const stem = (token: string): string => (token.split(/[\\/]/).pop() ?? token).replace(/\.(exe|cmd|js|mjs|cjs|ts|py)$/i, "")
  const first = tokens[0] ?? ""
  if (!RUNNERS.has(stem(first).toLowerCase())) return stem(first) || command
  const arg = tokens.slice(1).find((token) => !token.startsWith("-") && !FILLER.has(token))
  return arg === undefined ? stem(first) : stem(arg)
}
