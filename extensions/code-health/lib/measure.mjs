// Plain measures of one source file: functions (length, nesting, parameters), code lines and duplicated lines.
import { stripSource } from "./strip.mjs"

const CONTROL = /^(?:else\s+if|if|else|for|foreach|while|do|switch|try|catch|finally|using|lock|fixed|unsafe|checked|unchecked|select|case|default|when)\b/
const TYPE = /\b(?:class|interface|namespace|struct|enum|record|trait|impl)\b/
const NOT_NAMES = new Set(["if", "for", "foreach", "while", "switch", "catch", "return", "new", "await", "typeof", "sizeof", "base", "this", "super", "throw", "in", "of"])
const DUP_WINDOW = 6

// Top-level (...) groups of a header with the word right before each.
function parenGroups(header) {
  const groups = []
  let depth = 0
  let start = -1
  for (let i = 0; i < header.length; i++) {
    const c = header[i]
    if (c === "(") {
      if (depth === 0) start = i
      depth++
    } else if (c === ")" && depth > 0) {
      depth--
      if (depth === 0) {
        const before = header.slice(0, start).replace(/<[^<>]*>\s*$/, "").trimEnd()
        const word = /([A-Za-z_$][\w$]*)$/.exec(before)?.[1] ?? ""
        groups.push({ start, end: i, inner: header.slice(start + 1, i), word })
      }
    }
  }
  return { groups, open: depth > 0 }
}

// A list split on its top-level commas.
function splitTop(inner) {
  const parts = []
  let depth = 0
  let part = ""
  for (const c of inner) {
    if ("(<[{".includes(c)) depth++
    else if (")>]}".includes(c)) depth = Math.max(0, depth - 1)
    if (c === "," && depth === 0) {
      parts.push(part.trim())
      part = ""
    } else part += c
  }
  if (part.trim() !== "") parts.push(part.trim())
  return parts
}

export const countParams = (inner) => splitTop(inner).length

const ALLOWED_TAIL = /^(?::\s*[\w.<>[\]?,|&\s]*|throws\s+[\w.,\s]+|where\s+.*|const|noexcept|override|final|async)?$/

// What a "{" opens, from the text before it: a function (with name and parameters), a control block, or something else.
export function classifyHeader(raw) {
  const header = raw.replace(/\s+/g, " ").trim().replace(/^(?:@[\w.]+(?:\([^)]*\))?\s*)+/, "")
  if (CONTROL.test(header)) return { kind: "control" }
  if (/(?:=>|->)$/.test(header)) {
    const { groups } = parenGroups(header)
    const last = groups.at(-1)
    const name = /([A-Za-z_$][\w$]*)\s*(?::[^=]*)?=\s*(?:async\s*)?(?:\(|[A-Za-z_$][\w$]*\s*(?:=>|->))/.exec(header)?.[1] ?? "(anonymous)"
    return { kind: "function", name, params: last && header.slice(last.end + 1).trim().match(/^(?::[^=]*)?(?:=>|->)$/) ? countParams(last.inner) : 1 }
  }
  if (TYPE.test(header)) return { kind: "other" }
  const go = /^func\s*(?:\([^)]*\)\s*)?([A-Za-z_]\w*)?\s*(?:\[[^\]]*\])?\s*\(([^)]*)\)/.exec(header)
  if (go) return { kind: "function", name: go[1] ?? "(anonymous)", params: countParams(go[2]) }
  const { groups, open } = parenGroups(header)
  if (groups.length === 0 || open) return { kind: "other" }
  let sig = groups.at(-1)
  // C# constructors: Foo(int a) : base(a)
  if (["base", "this", "super"].includes(sig.word) && groups.length > 1) sig = groups.at(-2)
  const tail = header.slice(groups.at(-1).end + 1).trim()
  if (sig === groups.at(-1) && !ALLOWED_TAIL.test(tail)) return { kind: "other" }
  if (sig !== groups.at(-1) && !/^\s*:\s*(?:base|this|super)\s*\($/.test(header.slice(sig.end + 1, groups.at(-1).start + 1))) return { kind: "other" }
  if (sig.word === "function") return { kind: "function", name: "(anonymous)", params: countParams(sig.inner) }
  if (sig.word === "" || NOT_NAMES.has(sig.word)) return { kind: "other" }
  return { kind: "function", name: sig.word, params: countParams(sig.inner) }
}

function braceFunctions(code) {
  const functions = []
  const stack = []
  let header = ""
  let headerLine = 1
  let line = 1
  const innermostFunction = () => stack.findLastIndex((entry) => entry.kind === "function")
  for (const c of code) {
    if (c === "\n") {
      line++
      header += " "
      continue
    }
    if (c === "{") {
      const block = classifyHeader(header)
      const start = header.trim() === "" ? line : headerLine
      stack.push({ ...block, start, depth: 0 })
      if (block.kind === "control") {
        const at = innermostFunction()
        if (at >= 0) {
          const controls = stack.slice(at + 1).filter((entry) => entry.kind === "control").length
          stack[at].depth = Math.max(stack[at].depth, controls)
        }
      }
      header = ""
      continue
    }
    if (c === "}" || c === ";") {
      if (c === "}") {
        const block = stack.pop()
        if (block?.kind === "function") functions.push({ name: block.name, start: block.start, end: line, length: line - block.start + 1, params: block.params, depth: block.depth })
      }
      header = ""
      continue
    }
    if (header.trim() === "" && c.trim() !== "") headerLine = line
    header += c
  }
  return functions
}

const indentOf = (text) => {
  let width = 0
  for (const c of text) {
    if (c === " ") width++
    else if (c === "\t") width += 4
    else break
  }
  return width
}

const PY_CONTROL = /^(?:if|elif|else|for|while|try|except|finally|with|match|case|async\s+for|async\s+with)\b/

// Logical Python lines: a line plus the lines its open brackets or trailing backslash carry on to.
function pythonLogical(lines) {
  const logical = []
  let current = null
  let depth = 0
  lines.forEach((text, index) => {
    if (current === null) {
      if (text.trim() === "") return
      current = { start: index + 1, end: index + 1, indent: indentOf(text), text: text.trim() }
    } else {
      current.text += ` ${text.trim()}`
      current.end = index + 1
    }
    for (const c of text) {
      if ("([{".includes(c)) depth++
      else if (")]}".includes(c)) depth = Math.max(0, depth - 1)
    }
    if (depth === 0 && !text.trimEnd().endsWith("\\")) {
      logical.push(current)
      current = null
    }
  })
  if (current !== null) logical.push(current)
  return logical
}

function pythonFunctions(code) {
  const functions = []
  const stack = []
  let lastEnd = 0
  const close = (entry) => {
    if (entry.kind === "function") functions.push({ name: entry.name, start: entry.start, end: lastEnd, length: lastEnd - entry.start + 1, params: entry.params, depth: entry.depth })
  }
  for (const entry of pythonLogical(code.split("\n"))) {
    while (stack.length > 0 && stack.at(-1).indent >= entry.indent) close(stack.pop())
    if (entry.text.endsWith(":")) {
      const def = /^(?:async\s+)?def\s+(\w+)\s*\((.*)\)[^)]*:$/.exec(entry.text)
      if (def) {
        const params = splitTop(def[2]).map((part) => part.replace(/[:=].*$/, "").trim()).filter((part) => part !== "" && !["self", "cls", "*", "/"].includes(part)).length
        stack.push({ kind: "function", name: def[1], params, start: entry.start, indent: entry.indent, depth: 0 })
      } else {
        const kind = PY_CONTROL.test(entry.text) ? "control" : "other"
        stack.push({ kind, indent: entry.indent })
        const at = stack.findLastIndex((item) => item.kind === "function")
        if (kind === "control" && at >= 0) stack[at].depth = Math.max(stack[at].depth, stack.slice(at + 1).filter((item) => item.kind === "control").length)
      }
    }
    lastEnd = entry.end
  }
  while (stack.length > 0) close(stack.pop())
  return functions.sort((a, b) => a.start - b.start)
}

const TRIVIAL = /^[\s{}()[\];,]*$/
const IMPORT_LINE = /^(?:import|from|using|package|#include|export\s+\*?\s*from)\b/

// Lines that are part of a run of DUP_WINDOW or more lines found elsewhere in the same file.
export function duplicatedLines(codeLines) {
  const significant = []
  codeLines.forEach((text) => {
    const line = text.trim().replace(/\s+/g, " ")
    if (line.length >= 4 && !TRIVIAL.test(line) && !IMPORT_LINE.test(line)) significant.push(line)
  })
  const seen = new Map()
  const duplicated = new Set()
  for (let i = 0; i + DUP_WINDOW <= significant.length; i++) {
    const key = significant.slice(i, i + DUP_WINDOW).join("\n")
    const first = seen.get(key)
    if (first === undefined) {
      seen.set(key, i)
      continue
    }
    // An overlapping repeat (the same line many times) is not a copy.
    if (i - first < DUP_WINDOW) continue
    for (let k = 0; k < DUP_WINDOW; k++) {
      duplicated.add(first + k)
      duplicated.add(i + k)
    }
  }
  return { significant: significant.length, duplicated: duplicated.size }
}

// All measures of one file's text.
export function measureSource(text, lang) {
  const code = stripSource(text, lang)
  const lines = code.split("\n")
  const codeLines = lines.filter((line) => line.trim() !== "").length
  const functions = lang === "py" ? pythonFunctions(code) : braceFunctions(code)
  const dup = duplicatedLines(lines)
  return { codeLines, functions, duplicated: dup.duplicated, significant: dup.significant }
}
