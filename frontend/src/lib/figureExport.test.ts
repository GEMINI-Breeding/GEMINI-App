// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import {
  fileStem,
  lightness,
  mainSvg,
  rowsToCsv,
  svgMarkup,
} from "./figureExport"

describe("figure export", () => {
  it("writes CSV with quoting and first-seen columns", () => {
    const csv = rowsToCsv([
      { plot: 1, genotype: "MAGIC, 015", value: 3.5 },
      { plot: 2, value: null, note: 'say "hi"' },
    ])
    expect(csv.split("\n")).toEqual([
      "plot,genotype,value,note",
      '1,"MAGIC, 015",3.5,',
      '2,,,"say ""hi"""',
    ])
  })

  it("makes safe file names", () => {
    expect(fileStem("Pods / plot - GEMINI 26")).toBe("Pods_plot_-_GEMINI_26")
    expect(fileStem("  ")).toBe("figure")
  })

  it("picks the chart, not a legend icon, and saves it standalone", () => {
    const root = document.createElement("div")
    root.innerHTML =
      '<svg id="icon" width="10" height="10"></svg>' +
      '<svg id="chart" class="text-foreground" width="400" height="300"><rect class="fill-primary" width="5" height="5"/></svg>'
    document.body.appendChild(root)
    const [icon, chart] = root.querySelectorAll("svg")
    // jsdom has no layout: give the two their sizes.
    icon.getBoundingClientRect = () => ({ width: 10, height: 10 }) as DOMRect
    chart.getBoundingClientRect = () => ({ width: 400, height: 300 }) as DOMRect
    const s = mainSvg(root)
    expect(s?.id).toBe("chart")
    const markup = svgMarkup(s as SVGSVGElement, "Pods per plot")
    expect(markup).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(markup).toContain('width="400"')
    expect(markup).toContain("<title>Pods per plot</title>")
    expect(markup).toContain('fill="#ffffff"')
    // Classes are replaced by the styles they drew with.
    expect(markup).not.toContain("class=")
    root.remove()
  })

  it("carries the legend (drawn as HTML) into the saved figure", () => {
    const root = document.createElement("div")
    root.innerHTML =
      '<ul><li class="recharts-legend-item"><svg width="22" height="12"><rect width="20" height="10" fill-opacity="0.3"/></svg>' +
      '<span class="recharts-legend-item-text">Interquartile range</span></li></ul>' +
      '<svg id="chart" width="400" height="300"></svg>'
    document.body.appendChild(root)
    const chart = root.querySelector("#chart") as SVGSVGElement
    chart.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 400, height: 300 }) as DOMRect
    const span = root.querySelector("span") as HTMLElement
    span.getBoundingClientRect = () =>
      ({ left: 130, top: 10, width: 100, height: 14 }) as DOMRect
    const markup = svgMarkup(chart, "Season", root)
    expect(markup).toContain(">Interquartile range</text>")
    expect(markup).toContain('x="130"')
    expect(markup).toContain('fill-opacity="0.3"')
    root.remove()
  })

  it("reads how light a color is", () => {
    expect(lightness("oklch(0.985 0 0)")).toBeCloseTo(0.985)
    expect(lightness("rgb(255, 255, 255)")).toBeCloseTo(1)
    expect(lightness("rgb(0, 0, 0)")).toBe(0)
    expect(lightness("var(--x)")).toBeNull()
  })
})
