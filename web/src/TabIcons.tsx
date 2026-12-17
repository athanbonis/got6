import { useMemo } from "react"
import { shellPaths } from "./shell/shellPaths.js"

// The two bottom-bar glyphs, drawn here: fine hairlines in the shell's style, no icon set.
// Lead is the shell itself, drawn from the same shape module as the graph (shell/shellPaths.ts); Spaces is three stacked layers fading toward the back.
// Colour is currentColor (the tab sets it); non-scaling strokes stay one crisp line at any size.

const LAYERS: ReadonlyArray<readonly [string, number]> = [
  ["M21.9 5.6L21.9 5.9L21.7 6.2L21.5 6.5L21.1 6.8L20.6 7.1L20 7.4L19.4 7.6L18.7 7.9L17.8 8.1L17 8.2L16 8.3L15.1 8.4L14.1 8.4L13 8.4L12 8.3L11 8.3L9.9 8.2L8.9 8L8 7.9L7 7.8L6.2 7.6L5.3 7.4L4.6 7.2L4 7L3.4 6.8L2.9 6.6L2.5 6.4L2.3 6.1L2.1 5.9L2.1 5.6L2.1 5.3L2.3 5L2.5 4.7L2.9 4.4L3.4 4.1L4 3.8L4.6 3.6L5.3 3.3L6.2 3.1L7 3L8 2.9L8.9 2.8L9.9 2.8L11 2.8L12 2.8L13 2.9L14.1 3L15.1 3.2L16 3.3L17 3.4L17.8 3.6L18.7 3.8L19.4 4L20 4.2L20.6 4.4L21.1 4.6L21.5 4.8L21.7 5.1L21.9 5.3Z", 1],
  ["M22.4 5.6L22.4 6L22.2 6.4L21.9 6.8L21.5 7.2L21 7.6L20.5 7.9L19.8 8.2L19 8.5L18.1 8.8L17.2 9L16.3 9.1L15.2 9.2L14.2 9.3L13.1 9.3L12 9.3L10.9 9.2L9.8 9.1L8.8 8.9L7.7 8.7L6.8 8.5L5.9 8.3L5 8.1L4.2 7.8L3.5 7.6L3 7.3L2.5 7L2.1 6.7L1.8 6.3L1.6 6L1.6 5.6L1.6 5.2L1.8 4.8L2.1 4.4L2.5 4L3 3.6L3.5 3.3L4.2 3L5 2.7L5.9 2.4L6.8 2.2L7.7 2.1L8.8 2L9.8 1.9L10.9 1.9L12 1.9L13.1 2L14.2 2.1L15.2 2.3L16.3 2.5L17.2 2.7L18.1 2.9L19 3.1L19.8 3.4L20.5 3.6L21 3.9L21.5 4.2L21.9 4.5L22.2 4.9L22.4 5.2Z", 0.6],
  ["M21.9 12L21.9 12.3L21.7 12.6L21.5 12.9L21.1 13.2L20.6 13.5L20 13.8L19.4 14L18.7 14.1L17.8 14.3L17 14.4L16 14.5L15.1 14.5L14.1 14.5L13 14.5L12 14.5L11 14.5L9.9 14.4L8.9 14.3L8 14.2L7 14.2L6.2 14L5.3 13.9L4.6 13.7L4 13.6L3.4 13.4L2.9 13.1L2.5 12.9L2.3 12.6L2.1 12.3L2.1 12L2.1 11.7L2.3 11.4L2.5 11.1L2.9 10.8L3.4 10.5L4 10.2L4.6 10L5.3 9.9L6.2 9.7L7 9.6L8 9.5L8.9 9.5L9.9 9.5L11 9.5L12 9.5L13 9.5L14.1 9.6L15.1 9.7L16 9.8L17 9.8L17.8 10L18.7 10.1L19.4 10.3L20 10.4L20.6 10.6L21.1 10.9L21.5 11.1L21.7 11.4L21.9 11.7Z", 0.72],
  ["M22.4 12L22.4 12.4L22.2 12.8L21.9 13.2L21.5 13.6L21 14L20.5 14.3L19.8 14.6L19 14.8L18.1 15L17.2 15.2L16.3 15.3L15.2 15.4L14.2 15.4L13.1 15.4L12 15.4L10.9 15.4L9.8 15.3L8.8 15.2L7.7 15.1L6.8 14.9L5.9 14.8L5 14.6L4.2 14.4L3.5 14.1L3 13.8L2.5 13.5L2.1 13.2L1.8 12.8L1.6 12.4L1.6 12L1.6 11.6L1.8 11.2L2.1 10.8L2.5 10.4L3 10L3.5 9.7L4.2 9.4L5 9.2L5.9 9L6.8 8.8L7.7 8.7L8.8 8.6L9.8 8.6L10.9 8.6L12 8.6L13.1 8.6L14.2 8.7L15.2 8.8L16.3 8.9L17.2 9.1L18.1 9.2L19 9.4L19.8 9.6L20.5 9.9L21 10.2L21.5 10.5L21.9 10.8L22.2 11.2L22.4 11.6Z", 0.43],
  ["M21.9 18.4L21.9 18.7L21.7 19L21.5 19.3L21.1 19.6L20.6 19.8L20 20L19.4 20.2L18.7 20.3L17.8 20.5L17 20.6L16 20.7L15.1 20.7L14.1 20.8L13 20.8L12 20.9L11 20.9L9.9 20.9L8.9 20.9L8 20.8L7 20.8L6.2 20.7L5.3 20.5L4.6 20.3L4 20.1L3.4 19.9L2.9 19.6L2.5 19.3L2.3 19L2.1 18.7L2.1 18.4L2.1 18.1L2.3 17.8L2.5 17.5L2.9 17.2L3.4 17L4 16.8L4.6 16.6L5.3 16.5L6.2 16.3L7 16.2L8 16.1L8.9 16.1L9.9 16L11 16L12 15.9L13 15.9L14.1 15.9L15.1 15.9L16 16L17 16L17.8 16.1L18.7 16.3L19.4 16.5L20 16.7L20.6 16.9L21.1 17.2L21.5 17.5L21.7 17.8L21.9 18.1Z", 0.42],
  ["M22.4 18.4L22.4 18.8L22.2 19.2L21.9 19.6L21.5 19.9L21 20.2L20.5 20.5L19.8 20.8L19 21L18.1 21.2L17.2 21.3L16.3 21.5L15.2 21.6L14.2 21.7L13.1 21.7L12 21.8L10.9 21.8L9.8 21.8L8.8 21.7L7.7 21.7L6.8 21.5L5.9 21.4L5 21.2L4.2 20.9L3.5 20.7L3 20.3L2.5 20L2.1 19.6L1.8 19.2L1.6 18.8L1.6 18.4L1.6 18L1.8 17.6L2.1 17.2L2.5 16.9L3 16.6L3.5 16.3L4.2 16L5 15.8L5.9 15.6L6.8 15.5L7.7 15.3L8.8 15.2L9.8 15.1L10.9 15.1L12 15L13.1 15L14.2 15L15.2 15.1L16.3 15.1L17.2 15.3L18.1 15.4L19 15.6L19.8 15.9L20.5 16.1L21 16.5L21.5 16.8L21.9 17.2L22.2 17.6L22.4 18Z", 0.25],
]


function Hairlines({ paths, width }: { paths: ReadonlyArray<readonly [string, number]>; width: number }) {
  return (
    <g fill="none" stroke="currentColor" strokeWidth={width} strokeLinejoin="round" vectorEffect="non-scaling-stroke">
      {paths.map(([d, opacity]) => (
        <path key={d} d={d} strokeOpacity={opacity} vectorEffect="non-scaling-stroke" />
      ))}
    </g>
  )
}

const LEAD_PX = 24

export function LeadIcon({ className }: { className?: string }) {
  const paths = useMemo(() => shellPaths(LEAD_PX, window.devicePixelRatio), [])
  return (
    <svg className={className} width={LEAD_PX} height={LEAD_PX} viewBox={`0 0 ${LEAD_PX} ${LEAD_PX}`} aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeLinejoin="round" strokeLinecap="round">
        {paths.map((p, i) => (
          <path key={i} d={p.d} strokeWidth={p.width} strokeOpacity={p.opacity} vectorEffect="non-scaling-stroke" />
        ))}
      </g>
    </svg>
  )
}

export function SpacesIcon({ className }: { className?: string }) {
  return (
    <svg className={className} width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <Hairlines paths={LAYERS} width={0.8} />
    </svg>
  )
}
