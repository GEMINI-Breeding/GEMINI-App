import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

let result: unknown = null
vi.mock("@/client", () => ({
  JobsService: { apiJobsJobIdGetJob: async () => ({ result }) },
}))

import { DataSyncPanel } from "./DataSyncPanel"

const show = (r: unknown, aerial = false) => {
  result = r
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DataSyncPanel jobId="j1" status="completed" aerial={aerial} />
    </QueryClientProvider>,
  )
}
const base = {
  mode: "own_metadata",
  images: 10,
  located: 10,
  datasets: { "Raw/x/Images/": { images: 10, platform_log: 10 } },
}

describe("DataSyncPanel altitude notice", () => {
  it("says how many altitudes were estimated", async () => {
    show({ ...base, altitude: { estimated: 3, missing: 0 } })
    expect(await screen.findByTestId("data-sync-altitude")).toHaveTextContent(
      "3 images had no altitude — estimated from the nearest image in time.",
    )
  })

  it("explains when no image has an altitude", async () => {
    show({ ...base, altitude: { estimated: 0, missing: 10 } })
    expect(await screen.findByTestId("data-sync-altitude")).toHaveTextContent(
      "No image has an altitude",
    )
  })

  it("says nothing when every altitude was known (and for older jobs)", async () => {
    show({ ...base, altitude: { estimated: 0, missing: 0 } })
    await screen.findByTestId("data-sync-summary")
    expect(screen.queryByTestId("data-sync-altitude")).toBeNull()
  })
})

describe("DataSyncPanel flight log note", () => {
  const photoGps = {
    ...base,
    datasets: { "Raw/x/Images/": { images: 10, exif: 10 } },
  }

  it("asks for the flight log when a drone run used the photos' own GPS", async () => {
    show(photoGps, true)
    expect(await screen.findByTestId("data-sync-photo-gps")).toHaveTextContent(
      "upload the drone's flight log as GPS Logs, then run Data Sync again.",
    )
  })

  it.each([
    ["a log was read", { ...base, gps_logs: { "flight.bin": 900 } }, true],
    [
      "a log was read but some photos kept their own GPS",
      { ...photoGps, gps_logs: { "flight.bin": 900 } },
      true,
    ],
    [
      "an older job counted log fixes",
      { ...photoGps, platform_log_fixes: 9 },
      true,
    ],
    [
      "another sensor's track was used",
      { ...photoGps, mode: "cross_sensor" },
      true,
    ],
    ["it is a ground run", photoGps, false],
  ])("says nothing when %s", async (_, r, aerial) => {
    show(r, aerial)
    await screen.findByTestId("data-sync-summary")
    expect(screen.queryByTestId("data-sync-photo-gps")).toBeNull()
  })
})
