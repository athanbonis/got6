// Which files are scored and how their source is read.

const FAMILY = {
  ts: "js", tsx: "js", js: "js", jsx: "js", mjs: "js", cjs: "js", mts: "js", cts: "js",
  cs: "cs",
  py: "py",
  go: "go",
  java: "java",
}

const SKIPPED_PARTS = new Set(["node_modules", "dist", "build", "bin", "obj", "vendor", "out", "coverage", ".git"])

// "js", "cs", "py", "go", "java", or null for a file we do not score.
export function languageOf(file) {
  const name = file.split("/").pop() ?? ""
  if (name.endsWith(".d.ts") || /\.min\.js$/.test(name)) return null
  if (file.split("/").some((part) => SKIPPED_PARTS.has(part))) return null
  const dot = name.lastIndexOf(".")
  return dot < 0 ? null : (FAMILY[name.slice(dot + 1).toLowerCase()] ?? null)
}

// Python and the brace languages differ in comments; all share "..." and '...' strings.
export const usesHashComments = (lang) => lang === "py"
