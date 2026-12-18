/**
 * DeepLinks — opens the page a gemi:// link names (desktop app only). The
 * agent in a terminal prints such links when it needs the person on a page
 * (plot boundaries, Training → Validate); the desktop app hands the page's
 * path here, from a link opened while it runs or the one that launched it.
 * Renders nothing.
 */
import { useRouter } from "@tanstack/react-router"
import { useEffect } from "react"

/** In-app paths only: one leading slash, no scheme, no protocol-relative //. */
export function deepLinkPath(p: unknown): string | null {
  return typeof p === "string" && /^\/(?!\/)[^\s\\]*$/.test(p) ? p : null
}

type TauriWindow = {
  __TAURI_INTERNALS__?: unknown
  __GEMI_OPEN_PATH__?: string
}

export function DeepLinks() {
  const router = useRouter()
  useEffect(() => {
    const w = window as unknown as TauriWindow
    if (!w.__TAURI_INTERNALS__) return
    const go = (p: unknown) => {
      const path = deepLinkPath(p)
      if (path) router.history.push(path)
    }
    if (w.__GEMI_OPEN_PATH__) {
      go(w.__GEMI_OPEN_PATH__)
      w.__GEMI_OPEN_PATH__ = undefined
    }
    let stop: (() => void) | undefined
    let gone = false
    void import("@tauri-apps/api/event").then(({ listen }) =>
      listen<string>("deep-link-open", (e) => go(e.payload)).then((un) => {
        if (gone) un()
        else stop = un
      }),
    )
    return () => {
      gone = true
      stop?.()
    }
  }, [router])
  return null
}
