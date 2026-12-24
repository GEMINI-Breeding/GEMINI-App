// @vitest-environment jsdom
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query"
import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import { useEffect } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { OnboardingGate } from "@/features/agent/components/Welcome"
import { agentApi, type Onboarding } from "@/features/agent/lib/agentApi"

const mounted = vi.fn()
const unmounted = vi.fn()

/** Stands in for the app, with work in it that is not saved yet. */
function App() {
  useEffect(() => {
    mounted()
    return unmounted
  }, [])
  return <div>the app</div>
}

const NEW_USER: Onboarding = {
  system: { os: "macOS", summary: "", ram_gb: null },
  docker: "missing",
  ollama: "missing",
  models: [],
  recommended: null,
  advice: "",
  found: [],
  processing: { answered: false, stack_reachable: false, cluster: null },
  model: {
    answered: false,
    configured: false,
    reachable: false,
    model: null,
    where: null,
  },
}

/** Like a refused connection: it takes a moment to fail. */
const noAgent = () =>
  vi
    .spyOn(agentApi, "onboarding")
    .mockImplementation(
      () =>
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("no agent service")), 20),
        ),
    )

function open() {
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      <OnboardingGate>
        <App />
      </OnboardingGate>
    </QueryClientProvider>,
  )
  return client
}

describe("the app without an agent service", () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    mounted.mockClear()
    unmounted.mockClear()
  })
  afterEach(() => {
    focusManager.setFocused(undefined)
    cleanup()
    vi.restoreAllMocks()
  })

  it("stays open when the person comes back to the tab", async () => {
    const ask = noAgent()
    const client = open()
    await screen.findByText("the app")

    act(() => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    })
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(client.isFetching()).toBe(0))
    expect(mounted).toHaveBeenCalledTimes(1)
    expect(unmounted).not.toHaveBeenCalled()
  })

  it("stays open while anything else asks again", async () => {
    const ask = noAgent()
    const client = open()
    await screen.findByText("the app")

    await act(async () => {
      await client.invalidateQueries({ queryKey: ["agent"] })
    })
    expect(ask).toHaveBeenCalledTimes(2)
    expect(mounted).toHaveBeenCalledTimes(1)
    expect(unmounted).not.toHaveBeenCalled()
  })

  it("still welcomes a new user when the service was only slow to start", async () => {
    const ask = noAgent()
    const client = open()
    await screen.findByText("the app")

    ask.mockResolvedValue(NEW_USER)
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["agent"] })
    })
    expect(await screen.findByTestId("welcome")).not.toBeNull()
  })

  it("still waits for the first answer before opening", () => {
    vi.spyOn(agentApi, "onboarding").mockReturnValue(new Promise(() => {}))
    open()
    expect(screen.queryByText("Opening GEMI…")).not.toBeNull()
    expect(mounted).not.toHaveBeenCalled()
  })
})
