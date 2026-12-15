/**
 * Save a plot image with its detections as a figure for a paper or slides.
 *
 * The figure is drawn from the data, not captured from the screen: the image
 * at its full resolution, the boxes as shown (same colors, opacity and
 * names), a caption line under the image, a legend with each class's count,
 * and, when the ground size of a pixel is known, a scale bar. SVG keeps the
 * boxes editable; PNG is the same drawing rasterized at the image's own size.
 */
import { fileStem } from "@/lib/figureExport"

export interface FigureBox {
  class: string
  confidence: number
  /** Center and size in image pixels. */
  x: number
  y: number
  width: number
  height: number
}

export interface DetectionFigureOptions {
  /** The image as a data: URL (embedded, so the SVG stands alone). */
  href: string
  width: number
  height: number
  boxes: FigureBox[]
  colorOf: (cls: string) => string
  showLabels?: boolean
  opacity?: number
  /** Caption under the image (plot, accession, date, model). */
  caption?: string
  /** Counting threshold the boxes were kept at, for the legend. */
  threshold?: number
  /** Ground size of one pixel in cm: adds a scale bar. */
  cmPerPx?: number
}

const FONT = "Inter, 'Helvetica Neue', Arial, sans-serif"

const esc = (s: string) =>
  s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c,
  )

/** A round scale-bar length (1, 2 or 5 × 10^k cm) near a fifth of the width. */
export function scaleBarCm(widthPx: number, cmPerPx: number): number {
  const target = (widthPx * cmPerPx) / 5
  const k = 10 ** Math.floor(Math.log10(target))
  for (const m of [5, 2, 1]) if (m * k <= target) return m * k
  return k
}

const lengthLabel = (cm: number) =>
  cm >= 100 ? `${+(cm / 100).toFixed(2)} m` : `${+cm.toFixed(1)} cm`

export function detectionFigureSvg(o: DetectionFigureOptions): string {
  const W = o.width
  const H = o.height
  // Text scales with the image so it reads the same at any resolution.
  const fs = Math.max(12, Math.round(W / 60))
  const stroke = Math.max(2, Math.round(W / 400))
  const pad = Math.round(fs * 0.8)
  const counts = new Map<string, number>()
  for (const b of o.boxes) counts.set(b.class, (counts.get(b.class) ?? 0) + 1)
  const legendH = counts.size ? fs * 1.6 : 0
  const captionH = o.caption ? fs * 1.6 : 0
  const footer = Math.ceil(pad + captionH + legendH + (counts.size ? pad : 0))
  const opacity = o.opacity ?? 1
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H + footer}" viewBox="0 0 ${W} ${H + footer}" font-family="${FONT}">`,
    `<rect width="100%" height="100%" fill="#ffffff"/>`,
    `<image href="${o.href}" xlink:href="${o.href}" x="0" y="0" width="${W}" height="${H}"/>`,
    `<g fill="none" stroke-width="${stroke}" opacity="${opacity}">`,
  ]
  for (const b of o.boxes) {
    const c = o.colorOf(b.class)
    const x = b.x - b.width / 2
    const y = b.y - b.height / 2
    parts.push(
      `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${b.width.toFixed(1)}" height="${b.height.toFixed(1)}" stroke="${c}"/>`,
    )
    if (o.showLabels) {
      const t = `${b.class} ${Math.round(b.confidence * 100)}%`
      const lh = Math.round(fs * 0.9)
      const ty = Math.max(0, y - lh)
      parts.push(
        `<rect x="${x.toFixed(1)}" y="${ty.toFixed(1)}" width="${(t.length * lh * 0.55 + 6).toFixed(1)}" height="${lh}" fill="${c}" stroke="none"/>`,
        `<text x="${(x + 3).toFixed(1)}" y="${(ty + lh * 0.78).toFixed(1)}" font-size="${Math.round(lh * 0.8)}" fill="#ffffff" stroke="none">${esc(t)}</text>`,
      )
    }
  }
  parts.push("</g>")
  if (o.cmPerPx && o.cmPerPx > 0) {
    const cm = scaleBarCm(W, o.cmPerPx)
    const len = cm / o.cmPerPx
    const x0 = W - pad - len
    const y0 = H - pad
    parts.push(
      `<rect x="${(x0 - pad / 2).toFixed(1)}" y="${(y0 - fs * 1.6).toFixed(1)}" width="${(len + pad).toFixed(1)}" height="${(fs * 1.6 + pad / 2).toFixed(1)}" fill="#ffffff" opacity="0.8"/>`,
      `<rect x="${x0.toFixed(1)}" y="${(y0 - stroke * 2).toFixed(1)}" width="${len.toFixed(1)}" height="${stroke * 2}" fill="#111111"/>`,
      `<text x="${(x0 + len / 2).toFixed(1)}" y="${(y0 - stroke * 2 - fs * 0.3).toFixed(1)}" font-size="${fs}" text-anchor="middle" fill="#111111">${lengthLabel(cm)}</text>`,
    )
  }
  let y = H + pad
  if (o.caption) {
    parts.push(
      `<text x="${pad}" y="${(y + fs).toFixed(1)}" font-size="${fs}" fill="#111111">${esc(o.caption)}</text>`,
    )
    y += captionH
  }
  let x = pad
  for (const [cls, n] of counts) {
    const c = o.colorOf(cls)
    const label = `${cls}: ${n}`
    parts.push(
      `<rect x="${x}" y="${(y + fs * 0.15).toFixed(1)}" width="${fs}" height="${fs}" fill="none" stroke="${c}" stroke-width="${stroke}"/>`,
      `<text x="${x + fs * 1.4}" y="${(y + fs).toFixed(1)}" font-size="${fs}" fill="#333333">${esc(label)}</text>`,
    )
    x += Math.round(fs * 1.4 + label.length * fs * 0.6 + fs * 1.5)
  }
  if (counts.size && o.threshold != null)
    parts.push(
      `<text x="${x}" y="${(y + fs).toFixed(1)}" font-size="${fs}" fill="#666666">confidence ≥ ${o.threshold.toFixed(2)}</text>`,
    )
  parts.push("</svg>")
  return parts.join("")
}

async function toDataUrl(src: string): Promise<string> {
  if (src.startsWith("data:")) return src
  const blob = await (await fetch(src)).blob()
  return await new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(new Error("could not read the image"))
    r.readAsDataURL(blob)
  })
}

function save(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Save the figure as SVG or PNG. `src` is the image's (blob) URL. */
export async function saveDetectionFigure(
  src: string,
  opts: Omit<DetectionFigureOptions, "href" | "width" | "height"> & {
    width: number
    height: number
  },
  name: string,
  format: "svg" | "png",
): Promise<void> {
  const href = await toDataUrl(src)
  const markup = detectionFigureSvg({ ...opts, href })
  if (format === "svg") {
    save(new Blob([markup], { type: "image/svg+xml" }), `${fileStem(name)}.svg`)
    return
  }
  const img = new Image()
  const url = URL.createObjectURL(
    new Blob([markup], { type: "image/svg+xml;charset=utf-8" }),
  )
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error("could not draw the figure"))
      img.src = url
    })
    const canvas = document.createElement("canvas")
    canvas.width = img.naturalWidth || opts.width
    canvas.height = img.naturalHeight || opts.height
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new Error("no canvas")
    ctx.drawImage(img, 0, 0)
    const blob = await new Promise<Blob | null>((r) =>
      canvas.toBlob(r, "image/png"),
    )
    if (!blob) throw new Error("could not make the PNG")
    save(blob, `${fileStem(name)}.png`)
  } finally {
    URL.revokeObjectURL(url)
  }
}
