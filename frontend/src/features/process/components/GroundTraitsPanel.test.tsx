import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import type { Run } from "@/features/process/lib/runStore"

const mode = vi.fn()
const veg = vi.fn()
vi.mock("@/features/agent/lib/agentApi", () => ({
  agentApi: {
    mode: () => mode(),
    vegetationFraction: (p: string) => veg(p),
  },
}))
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }))
vi.mock("@/features/process/lib/runStore", () => ({ setStepState: vi.fn() }))

import { GroundTraitsPanel } from "./GroundTraitsPanel"

const run = { id: "r1", steps: {}, uploadScope: {} } as unknown as Run
const wrap = (ui: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>,
  )

describe("GroundTraitsPanel", () => {
  it("says why it can't run without plot images", async () => {
    mode.mockResolvedValue({})
    wrap(
      <GroundTraitsPanel run={run} imagesPrefix={null} hasPlotImages={false} />,
    )
    expect(screen.getByTestId("ground-traits-why").textContent).toMatch(
      /plot images first/,
    )
    expect(screen.getByTestId("ground-traits-run")).toBeDisabled()
  })

  it("says the agent is needed when it is off", async () => {
    mode.mockRejectedValue(new Error("down"))
    wrap(
      <GroundTraitsPanel
        run={run}
        imagesPrefix="Processed/x/PlotImages/"
        hasPlotImages
      />,
    )
    await waitFor(() =>
      expect(screen.getByTestId("ground-traits-why").textContent).toMatch(
        /agent service/,
      ),
    )
    expect(screen.getByTestId("ground-traits-run")).toBeDisabled()
  })

  it("measures and reports the plots", async () => {
    mode.mockResolvedValue({})
    veg.mockResolvedValue({ plots: 112, mean: 0.41, min: 0.1, max: 0.8 })
    wrap(
      <GroundTraitsPanel
        run={run}
        imagesPrefix="Processed/x/PlotImages/"
        hasPlotImages
      />,
    )
    await waitFor(() =>
      expect(screen.getByTestId("ground-traits-run")).not.toBeDisabled(),
    )
    await userEvent.click(screen.getByTestId("ground-traits-run"))
    await waitFor(() =>
      expect(screen.getByTestId("ground-traits-done").textContent).toMatch(
        /112 plots measured: mean 0.41/,
      ),
    )
    expect(veg).toHaveBeenCalledWith("Processed/x/PlotImages/")
  })
})
