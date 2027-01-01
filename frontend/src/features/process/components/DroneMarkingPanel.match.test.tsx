import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import {
  LocalFrame,
  type TrackCorrection,
} from "@/features/process/lib/droneMarking"
import type {
  PlotSelection,
  TrackPoint,
} from "@/features/process/lib/groundTrack"

// Leaflet draws lines only where it finds SVG, which it asks jsdom by this.
vi.hoisted(() => {
  Object.assign(SVGSVGElement.prototype, { createSVGRect: () => null })
})

const DIR = "Processed/2025/GEMINI/Davis/Legumes/2025-08-08/Drone/RGB/"
const frame = new LocalFrame(-121.778, 38.5365)
const square = (y: number) =>
  [
    [-0.5, y],
    [0.5, y],
    [0.5, y + 3],
    [-0.5, y + 3],
    [-0.5, y],
  ].map(([x, v]) => {
    const p = frame.toDeg([x, v])
    return [p.lon, p.lat]
  })
const boundaries = {
  type: "FeatureCollection",
  features: [0, 4, 8, 12].map((y, i) => ({
    type: "Feature",
    properties: { plot: i + 1 },
    geometry: { type: "Polygon", coordinates: [square(y)] },
  })),
}
let files: { object_name: string }[] = []

vi.mock("@/client", () => ({
  FilesService: { apiFilesListFilePathListFiles: async () => files },
  PlotGeometryService: {
    apiPlotGeometryVersionsLoadLoadVersion: async () => ({
      state_snapshot: { boundaries },
    }),
  },
}))
vi.mock("@/features/process/hooks/usePlotGeometry", () => ({
  useAllPlotGeometryVersions: () => ({
    data: [{ directory: DIR, version: 1, is_active: true, plot_count: 4 }],
  }),
}))

import { DroneMarkingPanel } from "./DroneMarkingPanel"

const points: TrackPoint[] = Array.from({ length: 81 }, (_, i) => ({
  image: `rgb-${i}.jpg`,
  ...frame.toDeg([0, i * 0.2]),
  direction: null,
}))
const scope = {
  year: "2025",
  experiment: "GEMINI",
  location: "Davis",
  population: "Legumes",
  date: "2025-08-08",
  platform: "Rover",
  sensor: "RGB",
}

let saved: TrackCorrection | null = null
let marks: PlotSelection[] = []
function Editor({ direction = "down" }: { direction?: string }) {
  const [c, setC] = useState<TrackCorrection | null>(null)
  const [image, setImage] = useState<string | null>(points[0].image)
  saved = c
  return (
    <DroneMarkingPanel
      scope={scope}
      points={points}
      lanes={1}
      defaultDirection={direction}
      initialCorrection={c}
      hasPlots={false}
      frame={{ image, url: null }}
      onFrame={setImage}
      onMarked={(s) => {
        marks = s
      }}
      onCorrection={setC}
    />
  )
}

const start = async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Editor />
    </QueryClientProvider>,
  )
  fireEvent.click(await screen.findByTestId("dm-toggle"))
  const match = await screen.findByTestId("dm-match")
  await waitFor(() => expect(match).toBeEnabled())
  fireEvent.click(match)
}
// jsdom gives the map no size: a click at 0 is its centre, which is on the
// track and then on the frame picked. Lower down is south, 1.5 cm a pixel.
const clickMap = (below = 0) =>
  fireEvent.click(screen.getByTestId("dm-map"), { clientY: below })

describe("matching points along the beds", () => {
  beforeEach(() => {
    files = []
  })

  it("a frame, then its spot on the map, makes a match that can be removed", async () => {
    await start()
    expect(screen.getByTestId("dm-ties")).toHaveTextContent("Click the track")
    expect(screen.getByTestId("dm-map")).toHaveClass("leaflet-container")
    clickMap()
    expect(await screen.findByTestId("dm-frame")).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText("Frame after"))
    clickMap(20)
    await waitFor(() => expect(saved?.ties).toHaveLength(1))
    expect(screen.queryByTestId("dm-frame")).toBeNull()
    expect(saved?.along_m).toHaveLength(1)
    expect(Math.abs(saved?.along_m?.[0][1] ?? 0)).toBeCloseTo(0.29, 1)

    fireEvent.click(screen.getByLabelText("Remove point 1"))
    await waitFor(() => expect(saved).toBeNull())
  })

  it("cancelling leaves the track alone", async () => {
    await start()
    clickMap()
    fireEvent.click(await screen.findByText("Cancel"))
    expect(screen.queryByTestId("dm-frame")).toBeNull()
    expect(saved).toBeNull()
  })

  it("says so when the flight has no orthomosaic", async () => {
    await start()
    await waitFor(() =>
      expect(screen.getByTestId("dm-ties")).toHaveTextContent(
        "no orthomosaic here",
      ),
    )
  })

  it("and does not when it has one", async () => {
    files = [{ object_name: `${DIR}odm_orthophoto.tif` }]
    await start()
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.getByTestId("dm-ties")).not.toHaveTextContent(
      "no orthomosaic here",
    )
  })
})

describe("stitch direction", () => {
  const mark = async (direction: string) => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Editor direction={direction} />
      </QueryClientProvider>,
    )
    fireEvent.click(await screen.findByTestId("dm-toggle"))
    const button = await screen.findByTestId("dm-mark")
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
  }

  it("warns when none was picked and leaves it empty, so saving asks", async () => {
    await mark("")
    expect(screen.getByTestId("dm-no-direction")).toBeInTheDocument()
    expect(screen.getByTestId("dm-direction")).toHaveTextContent(
      "Select direction",
    )
    expect(marks).toHaveLength(4)
    expect(marks.every((m) => m.direction === "")).toBe(true)
  })

  it("uses the direction the plots already have", async () => {
    await mark("right")
    expect(screen.queryByTestId("dm-no-direction")).toBeNull()
    expect(marks.every((m) => m.direction === "right")).toBe(true)
  })
})
