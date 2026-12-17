import { shellPaths, type ShellPath } from "./shell/shellPaths.js"

// The shell as a small still mark (the lead's avatar), drawn from the same shape module as the graph. Colour is currentColor. Decoration only.
const cache = new Map<string, ShellPath[]>()

function pathsFor(size: number): ShellPath[] {
  const dpr = typeof window === "undefined" ? 1 : window.devicePixelRatio
  const key = `${size}@${dpr}`
  let paths = cache.get(key)
  if (paths === undefined) {
    paths = shellPaths(size, dpr)
    cache.set(key, paths)
  }
  return paths
}

export function ShellMark({ size }: { size: number }) {
  return (
    <svg className="shell-mark" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeLinejoin="round" strokeLinecap="round">
        {pathsFor(size).map((p, i) => (
          <path key={i} d={p.d} strokeWidth={p.width} strokeOpacity={p.opacity} vectorEffect="non-scaling-stroke" />
        ))}
      </g>
    </svg>
  )
}
