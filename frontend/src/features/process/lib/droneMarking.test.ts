import { describe, expect, it } from "vitest"

import {
  applyTrackCorrection,
  correctedMsgsCsv,
  correctedPoints,
  dronePlots,
  estimateOffsets,
  LocalFrame,
  markFromDrone,
  passesOf,
  refitTies,
  snapToBeds,
  snapTrack,
  type TrackCorrection,
  tieAlong,
  tieReport,
  trackFit,
  trackGeometry,
  type XY,
} from "./droneMarking"
import type { TrackPoint } from "./groundTrack"

const LON0 = -121.778
const LAT0 = 38.5365
const frame = new LocalFrame(LON0, LAT0)

const BEDS = 5
const TIERS = 6
const SPACING = 1.52 // bed centre to bed centre, east-west
const PLOT = 3 // plot length north-south
const ALLEY = 1

/** Beds run north; plot "b-t" is bed b, tier t. */
function field(): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = []
  for (let b = 0; b < BEDS; b++)
    for (let t = 0; t < TIERS; t++) {
      const x0 = b * SPACING - 0.5
      const x1 = b * SPACING + 0.5
      const y0 = t * (PLOT + ALLEY)
      const y1 = y0 + PLOT
      const ring = [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
        [x0, y0],
      ].map(([x, y]) => {
        const { lon, lat } = frame.toDeg([x, y])
        return [lon, lat]
      })
      features.push({
        type: "Feature",
        properties: { plot: `${b + 1}-${t + 1}`, accession: `G${b}${t}` },
        geometry: { type: "Polygon", coordinates: [ring] },
      })
    }
  return { type: "FeatureCollection", features }
}

/**
 * A serpentine drive over the beds: one pass per bed (north on odd beds,
 * south on even), a turn at each end, a frame every 0.2 m. The GPS is off
 * by `shift` and the antenna is `left` metres left of the camera.
 */
function drive(shift: XY = [0, 0], left = 0): TrackPoint[] {
  const pts: TrackPoint[] = []
  const len = TIERS * (PLOT + ALLEY)
  let k = 0
  const push = (x: number, y: number) => {
    const { lon, lat } = frame.toDeg([x + shift[0], y + shift[1]])
    pts.push({
      image: `rgb-${String(k++).padStart(6, "0")}.jpg`,
      lat,
      lon,
      direction: null,
    })
  }
  for (let b = 0; b < BEDS; b++) {
    const north = b % 2 === 0
    // left of travel: west going north, east going south
    const x = b * SPACING + (north ? -left : left)
    for (let s = -2; s <= len + 2; s += 0.2) push(x, north ? s : len - s)
    // the turn: a short hop over to the next bed
    if (b < BEDS - 1) {
      const yEnd = north ? len + 2 : -2
      for (let s = 0.2; s < SPACING; s += 0.2)
        push(b * SPACING + s, yEnd + (north ? 1.5 : -1.5))
    }
  }
  return pts
}

describe("plot marking from drone boundaries", () => {
  it("splits a serpentine drive into one pass per bed", () => {
    const geo = trackGeometry(drive())!
    expect(geo.passes).toHaveLength(BEDS)
    expect(geo.passes[0].u[1]).toBeGreaterThan(0.99) // north
    expect(geo.passes[1].u[1]).toBeLessThan(-0.99) // south
  })

  it("finds every plot, in driving order, with its drone label", () => {
    const pts = drive()
    const geo = trackGeometry(pts)!
    const plots = dronePlots(field(), geo.frame)
    const fit = trackFit(geo.xy, geo.passes, plots)
    expect(fit.shifted).toBe(false)
    expect(fit.spacing_m).toBeCloseTo(SPACING, 1)
    const m = markFromDrone(pts, geo.located, geo.xy, geo.passes, plots, "down")
    expect(m.selections).toHaveLength(BEDS * TIERS)
    const labels = m.selections.map((s) => s.boundary?.label)
    expect(labels.slice(0, 7)).toEqual([
      "1-1",
      "1-2",
      "1-3",
      "1-4",
      "1-5",
      "1-6",
      "2-6",
    ])
    expect(m.selections.every((s) => s.direction === "down")).toBe(true)
    // plot 1-1 runs from y=0 to y=3: about 15 frames
    const first = m.selections[0]
    const a = pts.findIndex((p) => p.image === first.start_image)
    const b = pts.findIndex((p) => p.image === first.end_image)
    expect(b - a).toBeGreaterThan(12)
    expect(b - a).toBeLessThan(17)
  })

  it("notices a GPS shift and an off-centre antenna, and snapping fixes both", () => {
    const pts = drive([0.55, 0.3], 0.35)
    const geo = trackGeometry(pts)!
    const plots = dronePlots(field(), geo.frame)
    const before = trackFit(geo.xy, geo.passes, plots)
    expect(before.shifted).toBe(true)
    expect(before.offset_m).toBeGreaterThan(0.15)

    const est = estimateOffsets(geo.xy, geo.passes, plots)!
    expect(est.across_m).toBeCloseTo(-0.55, 1) // back west
    expect(est.left_m).toBeCloseTo(0.35, 1)
    expect(est.beds).toBe(BEDS)
    const c = snapToBeds(geo.xy, geo.passes, plots)
    const moved = applyTrackCorrection(geo.xy, geo.passes, c)
    const after = trackFit(moved, geo.passes, plots)
    expect(after.offset_m).toBeLessThan(0.05)
    expect(after.shifted).toBe(false)
    const m = markFromDrone(pts, geo.located, moved, geo.passes, plots, "down")
    expect(m.selections).toHaveLength(BEDS * TIERS)
  })

  it("names the rover-frame offset when passes alternate sides", () => {
    const pts = drive([0, 0], 0.6)
    const geo = trackGeometry(pts)!
    const plots = dronePlots(field(), geo.frame)
    const fit = trackFit(geo.xy, geo.passes, plots)
    expect(fit.shifted).toBe(true)
    expect(fit.reason).toMatch(/direction of travel/)
    // a left offset of 0.6 m, undone in the rover's frame
    const moved = applyTrackCorrection(geo.xy, geo.passes, {
      rover_m: [0, -0.6],
    })
    expect(trackFit(moved, geo.passes, plots).offset_m).toBeLessThan(0.05)
  })

  it("shifts along the beds with the whole-track shift", () => {
    const pts = drive([0, 1])
    const geo = trackGeometry(pts)!
    const moved = applyTrackCorrection(geo.xy, geo.passes, { shift_m: [0, -1] })
    const back = drive()
    moved.forEach((p, i) => {
      const { lat, lon } = geo.frame.toDeg(p)
      expect(lat).toBeCloseTo(back[i].lat as number, 8)
      expect(lon).toBeCloseTo(back[i].lon as number, 8)
    })
  })

  it("ignores short stops and jumps when splitting passes", () => {
    const xy: XY[] = []
    for (let y = 0; y < 20; y += 0.2) xy.push([0, y])
    for (let y = 30; y < 50; y += 0.2) xy.push([0, y]) // a 10 m gap: a new pass
    expect(passesOf(xy)).toHaveLength(2)
  })

  it("writes corrected positions into msgs_synced, keeping the rover's", () => {
    const csv =
      "/top/rgb_file,lat,lon,direction\nrgb-1.jpg,38.5,-121.7,North\nrgb-2.jpg,38.6,-121.8,North\n"
    const out = correctedMsgsCsv(
      csv,
      new Map([["rgb-1.jpg", { lat: 38.4, lon: -121.6 }]]),
    )
    const rows = out.trim().split("\n")
    expect(rows[0]).toBe("/top/rgb_file,lat,lon,direction,lat_raw,lon_raw")
    expect(rows[1]).toBe(
      "rgb-1.jpg,38.400000000,-121.600000000,North,38.5,-121.7",
    )
    expect(rows[2]).toBe("rgb-2.jpg,38.6,-121.8,North,38.6,-121.8")
  })

  describe("along-bed ties", () => {
    const pass = (y0 = 0, y1 = 60) =>
      passesOf(
        Array.from(
          { length: 301 },
          (_, i): XY => [0, y0 + ((y1 - y0) * i) / 300],
        ),
      )
    const tiesFor = (ys: number[], map: (y: number) => number) =>
      ys.map((y) => ({ track: [0, y] as XY, map: [0, map(y)] as XY }))
    const every = (step: number) =>
      Array.from({ length: Math.floor(60 / step) + 1 }, (_, i) => i * step)
    /** Largest error over the pass, metres. */
    const worst = (ys: number[], map: (y: number) => number) => {
      const p = pass()
      const c = tieAlong(p, tiesFor(ys, map))
      const xy = every(1).map((y): XY => [0, y])
      const all = [{ ...p[0], idx: xy.map((_, i) => i) }]
      const out = applyTrackCorrection(xy, all, c)
      return Math.max(...out.map((q, i) => Math.abs(q[1] - map(xy[i][1]))))
    }

    it("one tie shifts, two stretch", () => {
      expect(worst([20], (y) => y + 1.3)).toBeLessThan(0.01)
      // the ends beyond the ties follow the same stretch
      expect(worst([15, 45], (y) => 0.83 * y + 2)).toBeLessThan(0.01)
    })

    it("follows a map that is short and bent", () => {
      const map = (y: number) =>
        0.83 * y + 2 + 0.6 * Math.sin((y / 60) * Math.PI)
      expect(worst([0, 60], map)).toBeGreaterThan(0.5) // a stretch is not enough
      expect(worst(every(5), map)).toBeLessThan(0.05)
    })

    it("does the same for passes driven either way", () => {
      const map = (y: number) => 0.9 * y - 1
      for (const p of [pass(), pass(60, 0)]) {
        const c = tieAlong(p, tiesFor([10, 50], map))
        const xy: XY[] = p[0].idx.map((i) => [
          0,
          p[0].u[1] > 0 ? i / 5 : 60 - i / 5,
        ])
        const out = applyTrackCorrection(xy, p, c)
        out.forEach((q, i) => {
          expect(q[1]).toBeCloseTo(map(xy[i][1]), 2)
        })
      }
    })

    it("marks plots right on a short map, where snapping to beds does not", () => {
      const pts = drive()
      const geo = trackGeometry(pts)!
      // the drone map: the same field, 17% short and 1 m off
      const short = (y: number) => 0.83 * y + 1
      const fc = field()
      for (const f of fc.features) {
        const g = f.geometry as GeoJSON.Polygon
        g.coordinates[0] = g.coordinates[0].map(([lon, lat]) => {
          const [x, y] = frame.toM(lon, lat)
          const q = frame.toDeg([x, short(y)])
          return [q.lon, q.lat]
        })
      }
      const plots = dronePlots(fc, geo.frame)
      const at = (y: number): XY => {
        const { lon, lat } = frame.toDeg([0, y])
        return geo.frame.toM(lon, lat)
      }
      const ties = [0, 11, 23].map((y) => ({ track: at(y), map: at(short(y)) }))
      const frames = (moved: XY[]) => {
        const m = markFromDrone(
          pts,
          geo.located,
          moved,
          geo.passes,
          plots,
          "down",
        )
        const s = m.selections.find((q) => q.boundary?.label === "1-6")
        return s
          ? [s.start_image, s.end_image].map((n) => Number(n?.slice(4, 10)))
          : [999, 999]
      }
      const truth = [110, 125] // plot 1-6: y = 20 to 23, 0.2 m a frame from -2
      const snapped = snapToBeds(geo.xy, geo.passes, plots)
      const before = frames(applyTrackCorrection(geo.xy, geo.passes, snapped))
      expect(Math.abs(before[0] - truth[0])).toBeGreaterThan(5)
      const tied = tieAlong(geo.passes, ties, snapped)
      const after = frames(applyTrackCorrection(geo.xy, geo.passes, tied))
      expect(Math.abs(after[0] - truth[0])).toBeLessThanOrEqual(1)
      expect(Math.abs(after[1] - truth[1])).toBeLessThanOrEqual(1)
    })

    /** The field as a drone map that is 17% short along the beds has it. */
    const short = (y: number) => 0.83 * y + 1
    const shortField = () => {
      const fc = field()
      for (const f of fc.features) {
        const g = f.geometry as GeoJSON.Polygon
        g.coordinates[0] = g.coordinates[0].map(([lon, lat]) => {
          const [x, y] = frame.toM(lon, lat)
          const q = frame.toDeg([x, short(y)])
          return [q.lon, q.lat]
        })
      }
      return fc
    }
    /** GPS half a metre off across the beds, as in the snapping test. */
    const setup = () => {
      const pts = drive([0.55, 0.3], 0.35)
      const geo = trackGeometry(pts)!
      return { pts, geo, plots: dronePlots(shortField(), geo.frame) }
    }
    /** Match the frame of bed 1 at true position y with its spot on the map. */
    const match = (pts: TrackPoint[], y: number) => {
      const k = Math.round((y + 2) / 0.2)
      return { image: pts[k].image, ...frame.toDeg([0, short(y)]) }
    }
    /** How far the frame at y ends up from its spot, along the beds. */
    const miss = (
      { pts, geo }: ReturnType<typeof setup>,
      c: TrackCorrection,
      y: number,
    ) => {
      const k = Math.round((y + 2) / 0.2)
      const q = applyTrackCorrection(geo.xy, geo.passes, c)[k]
      const { lat, lon } = geo.frame.toDeg(q)
      expect(pts[k].lat).not.toBeNull()
      return Math.abs(frame.toM(lon, lat)[1] - short(y))
    }

    it("matched frames keep holding through snapping, nudging and saving", () => {
      const s = setup()
      const ties = [0, 12, 23].map((y) => match(s.pts, y))
      let c = refitTies(s.pts, s.geo, { ties })
      expect(miss(s, c, 18)).toBeLessThan(0.05)

      c = snapTrack(s.pts, s.geo, s.plots, c)
      expect(c.ties).toMatchObject(ties)
      expect(miss(s, c, 18)).toBeLessThan(0.05)
      const fit = trackFit(
        applyTrackCorrection(s.geo.xy, s.geo.passes, c),
        s.geo.passes,
        s.plots,
      )
      expect(fit.shifted).toBe(false) // and the passes sit on the beds

      const [e, n] = c.shift_m ?? [0, 0]
      c = refitTies(s.pts, s.geo, { ...c, shift_m: [e, n + 0.4] })
      expect(miss(s, c, 18)).toBeLessThan(0.05)
      c = refitTies(s.pts, s.geo, { ...c, rover_m: [0.3, 0] })
      expect(miss(s, c, 18)).toBeLessThan(0.05)

      const saved = JSON.parse(JSON.stringify(c)) as TrackCorrection
      expect(refitTies(s.pts, s.geo, saved).along_m).toEqual(c.along_m)
    })

    it("snapping keeps a shift along the beds when nothing is matched", () => {
      const s = setup()
      const c = snapTrack(s.pts, s.geo, s.plots, { shift_m: [0, 0.8] })
      expect(c.shift_m?.[1]).toBeCloseTo(0.8, 1)
      expect(c.along_m).toBeUndefined()
      expect(c.ties).toBeUndefined()
    })

    it("taking the last match away takes its correction away", () => {
      const s = setup()
      const c = refitTies(s.pts, s.geo, {
        shift_m: [0.1, 0],
        ties: [match(s.pts, 5)],
      })
      expect(c.along_m).toHaveLength(1)
      expect(refitTies(s.pts, s.geo, { ...c, ties: [] })).toEqual({
        shift_m: [0.1, 0],
      })
    })

    it("a match with no known place on this track is kept but not fitted", () => {
      const s = setup()
      const c: TrackCorrection = {
        along_m: [[0, 0.5]],
        ties: [{ image: "elsewhere.jpg", lat: LAT0, lon: LON0 }],
      }
      expect(refitTies(s.pts, s.geo, c)).toEqual(c)
      expect(tieReport(s.pts, s.geo, c).off).toEqual([null])
    })

    it("holds on another day's drive, which starts elsewhere or goes the other way", () => {
      const s = setup()
      const ties = [0, 6, 12, 18, 23].map((y) => match(s.pts, y))
      const saved = JSON.parse(
        JSON.stringify(refitTies(s.pts, s.geo, { ties })),
      ) as TrackCorrection
      const later = s.pts.map((p) => ({ ...p, image: `later-${p.image}` }))
      for (const pts of [later, later.slice(60), [...later].reverse()]) {
        const geo = trackGeometry(pts)!
        const c = refitTies(pts, geo, saved)
        const out = correctedPoints(pts, geo, c)
        const errs = pts.map((p, i) => {
          const y = frame.toM(p.lon as number, p.lat as number)[1] - 0.3
          const q = out[i]
          return Math.abs(
            frame.toM(q.lon as number, q.lat as number)[1] - short(y),
          )
        })
        expect(Math.max(...errs)).toBeLessThan(0.05)
        const { off, places } = tieReport(pts, geo, c)
        expect(places).toBe(5)
        for (const o of off) expect(Math.abs(o ?? 9)).toBeLessThan(0.05)
        // one more match there adds to them, and does not replace them
        const more = refitTies(pts, geo, {
          ...c,
          ties: [
            ...(c.ties ?? []),
            {
              image: pts[80].image,
              ...frame.toDeg([
                0,
                short(
                  frame.toM(pts[80].lon as number, pts[80].lat as number)[1] -
                    0.3,
                ),
              ]),
            },
          ],
        })
        expect(tieReport(pts, geo, more).shape).toBe("bend")
      }
    })

    it("shows which match is wrong and how much of the track they cover", () => {
      const s = setup()
      const ys = [0, 6, 12, 18]
      const good = refitTies(s.pts, s.geo, {
        ties: ys.map((y) => match(s.pts, y)),
      })
      const r = tieReport(s.pts, s.geo, good)
      expect(r.places).toBe(4)
      expect(r.shape).toBe("stretch")
      expect(Math.max(...r.off.map((o) => Math.abs(o ?? 9)))).toBeLessThan(0.05)
      expect(r.span_m).toBeCloseTo(18, 0)
      expect(r.track_m).toBeGreaterThan(27)

      const ties = ys.map((y) => match(s.pts, y))
      ties[1] = { ...ties[1], ...frame.toDeg([0, short(6) + 3]) }
      const bad = refitTies(s.pts, s.geo, { ties })
      const off = tieReport(s.pts, s.geo, bad).off.map((o) => Math.abs(o ?? 0))
      expect(off[1]).toBe(Math.max(...off))
      expect(off[1]).toBeGreaterThan(0.5)
    })

    it("no ties leaves the correction as it was", () => {
      const base = { shift_m: [1, 2] as XY }
      expect(tieAlong(pass(), [], base)).toEqual(base)
    })
  })
})
