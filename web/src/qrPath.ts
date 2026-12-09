import qrcode from "qrcode-generator"

// A QR code as one SVG path (one square per dark module), drawn by React: no HTML strings.
export function qrPath(text: string): { size: number; d: string } {
  const code = qrcode(0, "M")
  code.addData(text)
  code.make()
  const size = code.getModuleCount()
  const parts: string[] = []
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) if (code.isDark(row, col)) parts.push(`M${col} ${row}h1v1h-1z`)
  }
  return { size, d: parts.join("") }
}
