/**
 * Save a chart as a figure: SVG (editable in Illustrator / Inkscape), PNG
 * (for slides and papers, at three times screen size on white) and the data
 * behind it as CSV.
 *
 * The app's charts are SVG, but their colors and fonts often come from CSS
 * classes (Tailwind, chart themes). A saved SVG has no stylesheet, so the
 * styles that draw it are copied onto each element first.
 */

const STYLE_PROPS = [
  "fill",
  "fill-opacity",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-dasharray",
  "opacity",
  "font-family",
  "font-size",
  "font-weight",
  "text-anchor",
  "dominant-baseline",
  "visibility",
  "display",
] as const

/** The largest SVG inside `root` (the chart, not a legend icon). */
export function mainSvg(root: Element | null): SVGSVGElement | null {
  if (!root) return null
  let best: SVGSVGElement | null = null
  let area = 0
  for (const s of root.querySelectorAll("svg")) {
    const r = s.getBoundingClientRect()
    const a = r.width * r.height
    if (a > area) {
      area = a
      best = s as SVGSVGElement
    }
  }
  return best
}

/** Lightness (0–1) of a computed CSS color, when it can be read. */
export function lightness(color: string): number | null {
  const ok = /oklch\(\s*([\d.]+)(%?)/.exec(color)
  if (ok) return Number(ok[1]) / (ok[2] ? 100 : 1)
  const rgb = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(color)
  if (rgb) {
    const [r, g, b] = rgb.slice(1, 4).map(Number)
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
  }
  if (/^#fff(fff)?$|^white$/i.test(color.trim())) return 1
  return null
}

// Text this light would vanish on the figure's white background (the dark
// theme draws light text); it is saved dark instead.
const LIGHT_TEXT = 0.6
const TEXT_ON_WHITE = "#333333"

/** Copy the styles that draw `src` (and its descendants) onto `dst`. */
function inlineStyles(src: Element, dst: Element) {
  if (typeof window === "undefined") return
  const from = [src, ...src.querySelectorAll("*")]
  const to = [dst, ...dst.querySelectorAll("*")]
  from.forEach((el, i) => {
    const target = to[i] as SVGElement | undefined
    if (!target) return
    const cs = window.getComputedStyle(el)
    const isText = el.tagName.toLowerCase() === "text" || el.closest("text")
    const parts: string[] = []
    for (const p of STYLE_PROPS) {
      let v = cs.getPropertyValue(p)
      if (v && isText && p === "fill" && (lightness(v) ?? 0) > LIGHT_TEXT)
        v = TEXT_ON_WHITE
      if (v) parts.push(`${p}:${v}`)
    }
    // currentColor resolves against the element's own color.
    const color = cs.getPropertyValue("color")
    if (color) parts.push(`color:${color}`)
    target.setAttribute(
      "style",
      `${parts.join(";")};${target.getAttribute("style") ?? ""}`,
    )
    target.removeAttribute("class")
  })
}

const NS = "http://www.w3.org/2000/svg"

/** The chart's legend (Recharts draws it as HTML beside the SVG) as SVG:
 *  each item's swatch and text, placed where they are on screen relative
 *  to the chart. */
function legendGroup(root: Element, chart: DOMRect): SVGGElement | null {
  const items = root.querySelectorAll(".recharts-legend-item")
  if (!items.length) return null
  const g = document.createElementNS(NS, "g")
  for (const item of items) {
    const icon = item.querySelector("svg")
    if (icon) {
      const r = icon.getBoundingClientRect()
      const copy = icon.cloneNode(true) as SVGSVGElement
      inlineStyles(icon, copy)
      copy.setAttribute("x", String(r.left - chart.left))
      copy.setAttribute("y", String(r.top - chart.top))
      copy.setAttribute("width", String(r.width))
      copy.setAttribute("height", String(r.height))
      g.appendChild(copy)
    }
    const label =
      item.querySelector(".recharts-legend-item-text") ??
      item.querySelector("span")
    const text = (label ?? item).textContent?.trim()
    if (!text) continue
    const r = (label ?? item).getBoundingClientRect()
    const t = document.createElementNS(NS, "text")
    t.textContent = text
    t.setAttribute("x", String(r.left - chart.left))
    t.setAttribute("y", String(r.top - chart.top + r.height / 2))
    t.setAttribute("dominant-baseline", "central")
    const cs =
      typeof window === "undefined" || !label
        ? null
        : window.getComputedStyle(label)
    let fill = cs?.getPropertyValue("color") || TEXT_ON_WHITE
    if ((lightness(fill) ?? 0) > LIGHT_TEXT) fill = TEXT_ON_WHITE
    t.setAttribute("fill", fill)
    t.setAttribute(
      "font-family",
      cs?.getPropertyValue("font-family") || "sans-serif",
    )
    t.setAttribute("font-size", cs?.getPropertyValue("font-size") || "12px")
    g.appendChild(t)
  }
  return g
}

/** A standalone copy of `svg`: computed styles inlined, size fixed, white
 *  background, a title when given, and the legend when `root` (the element
 *  holding the chart) has one. */
export function svgMarkup(
  svg: SVGSVGElement,
  title?: string,
  root?: Element | null,
): string {
  const rect = svg.getBoundingClientRect()
  const width = Math.max(1, Math.round(rect.width))
  const height = Math.max(1, Math.round(rect.height))
  const copy = svg.cloneNode(true) as SVGSVGElement
  inlineStyles(svg, copy)
  copy.setAttribute("xmlns", NS)
  copy.setAttribute("width", String(width))
  copy.setAttribute("height", String(height))
  if (!copy.getAttribute("viewBox"))
    copy.setAttribute("viewBox", `0 0 ${width} ${height}`)
  const bg = document.createElementNS(NS, "rect")
  bg.setAttribute("x", "0")
  bg.setAttribute("y", "0")
  bg.setAttribute("width", "100%")
  bg.setAttribute("height", "100%")
  bg.setAttribute("fill", "#ffffff")
  copy.insertBefore(bg, copy.firstChild)
  const legend = root ? legendGroup(root, rect) : null
  if (legend) copy.appendChild(legend)
  if (title) {
    const t = document.createElementNS(NS, "title")
    t.textContent = title
    copy.insertBefore(t, copy.firstChild)
  }
  return new XMLSerializer().serializeToString(copy)
}

/** A file name from free text: letters, digits, dots, dashes. */
export function fileStem(name: string): string {
  return (
    name
      .trim()
      .replace(/[^\w.-]+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 120) || "figure"
  )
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

export function downloadSvg(
  svg: SVGSVGElement,
  name: string,
  root?: Element | null,
) {
  save(
    new Blob([svgMarkup(svg, name, root)], { type: "image/svg+xml" }),
    `${fileStem(name)}.svg`,
  )
}

/** PNG at `scale` times the size on screen (3: sharp in print). */
export async function downloadPng(
  svg: SVGSVGElement,
  name: string,
  root?: Element | null,
  scale = 3,
): Promise<void> {
  const markup = svgMarkup(svg, name, root)
  const rect = svg.getBoundingClientRect()
  const w = Math.max(1, Math.round(rect.width))
  const h = Math.max(1, Math.round(rect.height))
  const img = new Image()
  const url = URL.createObjectURL(
    new Blob([markup], { type: "image/svg+xml;charset=utf-8" }),
  )
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error("could not draw the chart"))
      img.src = url
    })
    const canvas = document.createElement("canvas")
    canvas.width = w * scale
    canvas.height = h * scale
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new Error("no canvas")
    ctx.fillStyle = "#ffffff"
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((r) =>
      canvas.toBlob(r, "image/png"),
    )
    if (!blob) throw new Error("could not make the PNG")
    save(blob, `${fileStem(name)}.png`)
  } finally {
    URL.revokeObjectURL(url)
  }
}

const cell = (v: unknown): string => {
  if (v == null) return ""
  const s = typeof v === "object" ? JSON.stringify(v) : String(v)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** CSV of rows (objects); columns in first-seen order, or as given. */
export function rowsToCsv(
  rows: Record<string, unknown>[],
  columns?: string[],
): string {
  const cols =
    columns ??
    rows.reduce<string[]>((acc, r) => {
      for (const k of Object.keys(r)) if (!acc.includes(k)) acc.push(k)
      return acc
    }, [])
  return [
    cols.map(cell).join(","),
    ...rows.map((r) => cols.map((c) => cell(r[c])).join(",")),
  ].join("\n")
}

export function downloadCsv(text: string, name: string) {
  save(new Blob([text], { type: "text/csv" }), `${fileStem(name)}.csv`)
}
