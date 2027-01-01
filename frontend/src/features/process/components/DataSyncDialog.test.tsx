import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

let files: { object_name: string }[] = []
vi.mock("@/client", () => ({
  FilesService: { apiFilesListFilePathListFiles: async () => files },
}))
vi.mock("@/lib/auth", () => ({ isLoggedIn: () => true }))

import { DataSyncDialog } from "./DataSyncDialog"

const scope = {
  year: "2024",
  experiment: "E",
  location: "L",
  population: "P",
  date: "2024-07-15",
  platform: "Drone",
  sensor: "RGB",
}
const show = (aerial: boolean) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DataSyncDialog
        open
        scope={scope}
        aerial={aerial}
        busy={false}
        onClose={() => {}}
        onStart={() => {}}
      />
    </QueryClientProvider>,
  )
const logs = () => screen.findByTestId("data-sync-logs")

describe("DataSyncDialog GPS logs", () => {
  beforeEach(() => {
    files = []
  })

  it("asks for the flight log on a drone run without one", async () => {
    show(true)
    const line = await logs()
    await waitFor(() =>
      expect(line).toHaveTextContent(
        "upload the drone's flight log as GPS Logs first.",
      ),
    )
  })

  it("keeps the short line on a ground run", async () => {
    show(false)
    const line = await logs()
    await waitFor(() => expect(line).toHaveTextContent("No GPS log for these"))
    expect(line).not.toHaveTextContent("flight log")
  })

  it("names the log when there is one", async () => {
    files = [
      { object_name: "Raw/2024/E/L/P/2024-07-15/Drone/RGB/Metadata/f.bin" },
    ]
    show(true)
    const line = await logs()
    await waitFor(() => expect(line).toHaveTextContent("GPS log found: f.bin"))
    expect(line).not.toHaveTextContent("phone")
  })
})
