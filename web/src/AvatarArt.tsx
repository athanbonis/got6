import type { ReactNode } from "react"
import type { AvatarId } from "../../src/shared/avatars.js"

// One style for all: light pastel bodies, dark dot eyes, round strokes, on a 40x40 board.
const CREAM = "#fdf6e9"
const MINT = "#b8f0c8"
const PEACH = "#ffcfae"
const LILAC = "#ddd3ff"
const SKY = "#c4e6ff"
const BUTTER = "#ffe28a"
const SALMON = "#ffb3a7"
const INK = "#262335"
const CHEEK = "#f6a5b5"

const line = { fill: "none", stroke: INK, strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round" } as const

function Eyes({ y, dx = 5, cx = 20, r = 2.2 }: { y: number; dx?: number; cx?: number; r?: number }) {
  return (
    <>
      <circle cx={cx - dx} cy={y} r={r} fill={INK} />
      <circle cx={cx + dx} cy={y} r={r} fill={INK} />
    </>
  )
}

function Smile({ y, cx = 20, w = 3.5 }: { y: number; cx?: number; w?: number }) {
  return <path d={`M${cx - w} ${y} Q${cx} ${y + w * 0.9} ${cx + w} ${y}`} {...line} />
}

function Cheeks({ y, dx = 8.5, cx = 20 }: { y: number; dx?: number; cx?: number }) {
  return (
    <>
      <ellipse cx={cx - dx} cy={y} rx={2.2} ry={1.4} fill={CHEEK} />
      <ellipse cx={cx + dx} cy={y} rx={2.2} ry={1.4} fill={CHEEK} />
    </>
  )
}

const ART: Readonly<Record<AvatarId, () => ReactNode>> = {
  robot: () => (
    <>
      <path d="M20 10V6" {...line} stroke={CREAM} />
      <circle cx={20} cy={5.5} r={2.3} fill={BUTTER} />
      <rect x={6} y={16} width={4} height={8} rx={1.5} fill={SKY} />
      <rect x={30} y={16} width={4} height={8} rx={1.5} fill={SKY} />
      <rect x={9} y={10} width={22} height={20} rx={5} fill={CREAM} />
      <rect x={13} y={14.5} width={14} height={8} rx={3} fill={SKY} />
      <Eyes y={18.5} dx={3.5} r={1.9} />
      <rect x={15} y={25} width={10} height={2.4} rx={1.2} fill={INK} />
      <rect x={13} y={32} width={14} height={10} rx={3} fill={CREAM} />
    </>
  ),
  visor: () => (
    <>
      <circle cx={7} cy={20} r={2.6} fill={BUTTER} />
      <circle cx={33} cy={20} r={2.6} fill={BUTTER} />
      <circle cx={20} cy={20} r={13} fill={LILAC} />
      <rect x={10} y={14} width={20} height={9} rx={4.5} fill={INK} />
      <circle cx={15.5} cy={18.5} r={2} fill={BUTTER} />
      <circle cx={24.5} cy={18.5} r={2} fill={BUTTER} />
      <Smile y={27} w={3} />
    </>
  ),
  blob: () => (
    <>
      <path d="M7 35C5 22 10 9 20 9C30 9 35 22 33 35C30 33 28 36 25 34C22 36 18 36 15 34C12 36 10 33 7 35Z" fill={MINT} />
      <Eyes y={20} dx={4.5} />
      <Smile y={25} />
      <Cheeks y={24} dx={8} />
    </>
  ),
  ghost: () => (
    <>
      <path d="M9 34V19C9 12 14 7 20 7C26 7 31 12 31 19V34L27.5 31L24 34L20 31L16 34L12.5 31Z" fill={CREAM} />
      <path d="M9 22L5 25M31 22L35 25" {...line} stroke={CREAM} strokeWidth={3} />
      <ellipse cx={16} cy={18} rx={1.8} ry={2.6} fill={INK} />
      <ellipse cx={24} cy={18} rx={1.8} ry={2.6} fill={INK} />
      <ellipse cx={20} cy={25} rx={2} ry={2.4} fill={INK} />
      <Cheeks y={22} dx={7.5} />
    </>
  ),
  cat: () => (
    <>
      <path d="M8 19L10 5L19 12Z" fill={PEACH} />
      <path d="M32 19L30 5L21 12Z" fill={PEACH} />
      <path d="M10.5 15L11.3 8.5L15.5 12Z" fill={CHEEK} />
      <path d="M29.5 15L28.7 8.5L24.5 12Z" fill={CHEEK} />
      <ellipse cx={20} cy={22} rx={13} ry={11.5} fill={PEACH} />
      <Eyes y={20} dx={5} />
      <path d="M18.5 24H21.5L20 25.6Z" fill={CHEEK} stroke={CHEEK} strokeLinejoin="round" />
      <path d="M17 27Q18.5 28.6 20 26.8Q21.5 28.6 23 27" {...line} strokeWidth={1.4} />
      <path d="M5 23H11M5.5 26.5L11 25.5M35 23H29M34.5 26.5L29 25.5" {...line} strokeWidth={1} />
    </>
  ),
  fox: () => (
    <>
      <path d="M7 15L9 4L17 11Z" fill={SALMON} />
      <path d="M33 15L31 4L23 11Z" fill={SALMON} />
      <path d="M5 13Q20 6 35 13Q32 27 20 35Q8 27 5 13Z" fill={SALMON} />
      <path d="M11 21Q20 18 29 21Q26 30 20 35Q14 30 11 21Z" fill={CREAM} />
      <Eyes y={17.5} dx={6} />
      <circle cx={20} cy={30} r={1.9} fill={INK} />
      <path d="M17.5 25.5Q20 27 22.5 25.5" {...line} strokeWidth={1.4} />
    </>
  ),
  owl: () => (
    <>
      <path d="M8 13L9 5L15 10ZM32 13L31 5L25 10Z" fill={SKY} />
      <ellipse cx={20} cy={23} rx={13} ry={14} fill={SKY} />
      <ellipse cx={20} cy={29} rx={8} ry={7} fill={CREAM} />
      <circle cx={14.5} cy={19} r={5} fill={CREAM} />
      <circle cx={25.5} cy={19} r={5} fill={CREAM} />
      <Eyes y={19} dx={5.5} r={2.5} />
      <path d="M18.3 23.5H21.7L20 27Z" fill={BUTTER} stroke={BUTTER} strokeLinejoin="round" />
      <path d="M16 31L17.5 32.5L19 31M21 31L22.5 32.5L24 31" {...line} strokeWidth={1.2} />
    </>
  ),
  frog: () => (
    <>
      <circle cx={12.5} cy={15} r={6} fill={MINT} />
      <circle cx={27.5} cy={15} r={6} fill={MINT} />
      <ellipse cx={20} cy={25} rx={15} ry={10.5} fill={MINT} />
      <circle cx={12.5} cy={15} r={3.4} fill={CREAM} />
      <circle cx={27.5} cy={15} r={3.4} fill={CREAM} />
      <Eyes y={15.3} dx={7.5} r={2} />
      <path d="M11 26Q20 33 29 26" {...line} />
      <Cheeks y={24} dx={11} />
    </>
  ),
  bear: () => (
    <>
      <circle cx={10} cy={11} r={5.5} fill={PEACH} />
      <circle cx={30} cy={11} r={5.5} fill={PEACH} />
      <circle cx={10} cy={11} r={2.7} fill={CHEEK} />
      <circle cx={30} cy={11} r={2.7} fill={CHEEK} />
      <circle cx={20} cy={22} r={13} fill={PEACH} />
      <ellipse cx={20} cy={27} rx={6.5} ry={5} fill={CREAM} />
      <Eyes y={19} dx={6} />
      <ellipse cx={20} cy={25.3} rx={2.3} ry={1.6} fill={INK} />
      <path d="M17.6 28.4Q20 30 22.4 28.4" {...line} strokeWidth={1.4} />
    </>
  ),
  bunny: () => (
    <>
      <ellipse cx={14} cy={11} rx={4} ry={10} fill={CREAM} />
      <ellipse cx={26} cy={11} rx={4} ry={10} fill={CREAM} />
      <ellipse cx={14} cy={11} rx={1.8} ry={7} fill={CHEEK} />
      <ellipse cx={26} cy={11} rx={1.8} ry={7} fill={CHEEK} />
      <circle cx={20} cy={26} r={11.5} fill={CREAM} />
      <Eyes y={24} dx={4.8} />
      <ellipse cx={20} cy={28} rx={1.6} ry={1.1} fill={CHEEK} />
      <path d="M17.5 30.5Q20 32 22.5 30.5" {...line} strokeWidth={1.4} />
      <Cheeks y={28.5} dx={8} />
    </>
  ),
  penguin: () => (
    <>
      <ellipse cx={20} cy={24} rx={14} ry={16} fill={SKY} />
      <path d="M20 17C17 13 9 15 10 23C10.5 30 15 34 20 34C25 34 29.5 30 30 23C31 15 23 13 20 17Z" fill={CREAM} />
      <Eyes y={21} dx={4.5} />
      <path d="M17.5 24.5H22.5L20 28Z" fill={BUTTER} stroke={BUTTER} strokeLinejoin="round" />
      <Cheeks y={26} dx={7.5} />
    </>
  ),
  chick: () => (
    <>
      <path d="M20 11Q17 5 14 7Q18 7 20 11ZM20 11Q22 4 26 6Q22 7 20 11Z" fill={BUTTER} />
      <circle cx={20} cy={24} r={13} fill={BUTTER} />
      <path d="M31 25Q36 23 35 19Q32 23 29 22Z" fill={CREAM} />
      <Eyes y={22} dx={5} />
      <path d="M17.5 26L20 24.3L22.5 26L20 28.4Z" fill={SALMON} stroke={SALMON} strokeLinejoin="round" />
      <Cheeks y={27} dx={8.5} />
    </>
  ),
  fish: () => (
    <>
      <path d="M29 20L37 12V28Z" fill={SKY} stroke={SKY} strokeLinejoin="round" strokeWidth={2} />
      <path d="M17 12Q22 6 25 13Z" fill={SKY} />
      <ellipse cx={18} cy={20.5} rx={13} ry={9.5} fill={SKY} />
      <path d="M21 14Q24 20.5 21 27M25 15.5Q27.5 20.5 25 25.5" {...line} strokeWidth={1.2} />
      <circle cx={11.5} cy={18.5} r={2.6} fill={INK} />
      <circle cx={12.4} cy={17.6} r={0.9} fill={CREAM} />
      <path d="M8 23.5Q10 25.5 12.5 24" {...line} strokeWidth={1.4} />
    </>
  ),
  octopus: () => (
    <>
      <rect x={7} y={22} width={5} height={13} rx={2.5} fill={LILAC} />
      <rect x={13.5} y={23} width={5} height={14} rx={2.5} fill={LILAC} />
      <rect x={21.5} y={23} width={5} height={14} rx={2.5} fill={LILAC} />
      <rect x={28} y={22} width={5} height={13} rx={2.5} fill={LILAC} />
      <path d="M7 24C7 12 12 6 20 6C28 6 33 12 33 24Z" fill={LILAC} />
      <Eyes y={16.5} dx={5} />
      <Smile y={20.5} w={3} />
      <Cheeks y={20} dx={9} />
    </>
  ),
  mushroom: () => (
    <>
      <rect x={13} y={19} width={14} height={17} rx={5.5} fill={CREAM} />
      <path d="M4 21Q4 6 20 6Q36 6 36 21Q36 23 33 23H7Q4 23 4 21Z" fill={SALMON} />
      <circle cx={12} cy={13} r={2.4} fill={CREAM} />
      <circle cx={21} cy={10} r={1.8} fill={CREAM} />
      <circle cx={28.5} cy={15} r={2.2} fill={CREAM} />
      <Eyes y={27.5} dx={3.5} r={1.8} />
      <Smile y={31} w={2.4} />
    </>
  ),
  cactus: () => (
    <>
      <path d="M13 24H10Q7.5 24 7.5 21.5V16M27 21H30Q32.5 21 32.5 18.5V13" {...line} stroke={MINT} strokeWidth={4.5} />
      <rect x={13} y={8} width={14} height={30} rx={7} fill={MINT} />
      <circle cx={20} cy={7.5} r={2.8} fill={CHEEK} />
      <Eyes y={17} dx={3.3} r={1.9} />
      <Smile y={21.5} w={2.4} />
      <path d="M16 27V28.5M24 29V30.5M19 32V33.5" {...line} strokeWidth={1.1} />
    </>
  ),
  cyclops: () => (
    <>
      <path d="M14 10L11 4M26 10L29 4" {...line} stroke={SKY} strokeWidth={2.2} />
      <circle cx={11} cy={4} r={2} fill={BUTTER} />
      <circle cx={29} cy={4} r={2} fill={BUTTER} />
      <rect x={8} y={9} width={24} height={26} rx={11} fill={SKY} />
      <circle cx={20} cy={19} r={6.5} fill={CREAM} />
      <circle cx={20} cy={19.5} r={3.4} fill={INK} />
      <circle cx={21.2} cy={18.3} r={1.1} fill={CREAM} />
      <path d="M15 28Q20 31.5 25 28" {...line} />
      <path d="M18.6 29.4V31.3H20.4V29.7" fill={CREAM} stroke={INK} strokeWidth={0.9} strokeLinejoin="round" />
    </>
  ),
  horns: () => (
    <>
      <path d="M11 14L8.5 4L16.5 11Z" fill={BUTTER} stroke={BUTTER} strokeLinejoin="round" />
      <path d="M29 14L31.5 4L23.5 11Z" fill={BUTTER} stroke={BUTTER} strokeLinejoin="round" />
      <rect x={7} y={11} width={26} height={24} rx={10} fill={SALMON} />
      <Eyes y={20} dx={5} />
      <path d="M13 25Q20 32.5 27 25Z" fill={INK} stroke={INK} strokeLinejoin="round" />
      <path d="M15.5 25.6L16.8 28L18 26ZM24.5 25.6L23.2 28L22 26Z" fill={CREAM} />
    </>
  ),
  star: () => (
    <>
      <path
        d="M20 6L24.1 15.3L34.3 16.4L26.7 23.2L28.8 33.1L20 28L11.2 33.1L13.3 23.2L5.7 16.4L15.9 15.3Z"
        fill={BUTTER}
        stroke={BUTTER}
        strokeWidth={3}
        strokeLinejoin="round"
      />
      <Eyes y={20} dx={3.6} r={1.9} />
      <Smile y={23.5} w={2.6} />
      <Cheeks y={23.5} dx={6.5} />
    </>
  ),
  cloud: () => (
    <>
      <circle cx={12} cy={24} r={7.5} fill={CREAM} />
      <circle cx={20.5} cy={18} r={10} fill={CREAM} />
      <circle cx={29} cy={24} r={7.5} fill={CREAM} />
      <rect x={12} y={22} width={17} height={9.5} fill={CREAM} />
      <Eyes y={22} dx={4.5} />
      <Smile y={26} w={2.6} />
      <Cheeks y={26} dx={8.5} />
    </>
  ),
  moon: () => (
    <>
      <path d="M19.4 6A14 14 0 1 0 33.7 22.7A11 11 0 0 1 19.4 6Z" fill={BUTTER} />
      <path d="M9.5 18Q12 20.4 14.5 18" {...line} />
      <path d="M11 25Q13.5 27.4 16 25.4" {...line} />
      <ellipse cx={10.5} cy={22} rx={1.9} ry={1.2} fill={CHEEK} />
      <circle cx={32} cy={9} r={1.4} fill={CREAM} />
      <circle cx={35} cy={14} r={0.9} fill={CREAM} />
    </>
  ),
  planet: () => (
    <>
      <ellipse cx={20} cy={21} rx={17} ry={5} transform="rotate(-18 20 21)" {...line} stroke={BUTTER} strokeWidth={2.6} />
      <circle cx={20} cy={21} r={11} fill={LILAC} />
      <path d="M3 21A17 5 0 0 0 37 21" transform="rotate(-18 20 21)" {...line} stroke={BUTTER} strokeWidth={2.6} />
      <Eyes y={18.5} dx={4} r={1.9} />
      <Smile y={21.5} w={2.4} />
    </>
  ),
  turtle: () => (
    <>
      <rect x={9} y={25} width={6} height={8} rx={2.5} fill={BUTTER} />
      <rect x={23} y={25} width={6} height={8} rx={2.5} fill={BUTTER} />
      <circle cx={32} cy={21} r={5.5} fill={BUTTER} />
      <path d="M5 27Q5 10 19 10Q33 10 33 27Z" fill={MINT} />
      <rect x={4} y={25} width={30} height={4} rx={2} fill={CREAM} />
      <path d="M12 25L15 17L23 17L26 25M15 17L19 11M23 17L19 11" {...line} strokeWidth={1.1} />
      <circle cx={33.3} cy={19.8} r={1.5} fill={INK} />
      <path d="M31.5 23.2Q33.5 24.6 35.6 23" {...line} strokeWidth={1.2} />
    </>
  ),
  cube: () => (
    <>
      <path d="M8 13L14 7H34L28 13Z" fill={CREAM} />
      <path d="M28 13L34 7V27L28 33Z" fill={LILAC} />
      <rect x={8} y={13} width={20} height={20} rx={1.5} fill={SKY} />
      <Eyes y={21} dx={4} cx={18} r={1.9} />
      <Smile y={25} cx={18} w={2.6} />
      <Cheeks y={25} dx={6.5} cx={18} />
    </>
  ),
}

export function AvatarArt({ id }: { id: AvatarId }) {
  const draw = ART[id]
  return (
    <svg className="avatar-art" viewBox="0 0 40 40" aria-hidden="true" focusable="false">
      {draw()}
    </svg>
  )
}
