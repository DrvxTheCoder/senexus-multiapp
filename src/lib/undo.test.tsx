// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The rule this pins: **a destructive write is sent only once its "Annuler"
 * toast has closed without that click** — and sent exactly once, whatever
 * closes it.
 */

type ToastOptions = {
  duration?: number
  action?: { label: string; onClick: () => void }
  onAutoClose?: () => void
  onDismiss?: () => void
}

const toasts: { message: string; options: ToastOptions }[] = []
const dismissed: (string | number | undefined)[] = []

vi.mock("@/lib/toast", () => ({
  notify: {
    success: (message: string, options: ToastOptions = {}) => {
      toasts.push({ message, options })
      return toasts.length
    },
    error: vi.fn(),
    dismiss: (id?: string | number) => {
      dismissed.push(id)
    },
  },
}))

// The queue is module state, so each test gets a fresh copy of it.
let undo: typeof import("./undo")

beforeEach(async () => {
  vi.resetModules()
  toasts.length = 0
  dismissed.length = 0
  undo = await import("./undo")
})

afterEach(async () => {
  // Sends whatever a test left queued, so no page-leave guard outlives it.
  window.dispatchEvent(new Event("beforeunload", { cancelable: true }))
  await act(async () => {})
  cleanup()
  vi.useRealTimers()
})

function queue(overrides: Partial<Parameters<typeof undo.deferWrite>[0]> = {}) {
  const commit = vi.fn(async () => true)
  const queued = undo.deferWrite({ message: "Pièce supprimée.", commit, ...overrides })
  const toast = toasts.at(-1)!
  return { commit: (overrides.commit as typeof commit | undefined) ?? commit, queued, toast }
}

/** Lets the commit's promise chain run to the end. */
const settled = () => act(async () => {})

describe("deferWrite", () => {
  it("writes nothing while the toast is up, then writes once when it closes", async () => {
    const { commit, toast } = queue()

    expect(toast.message).toBe("Pièce supprimée.")
    expect(toast.options.duration).toBe(5000)
    expect(toast.options.action?.label).toBe("Annuler")
    expect(commit).not.toHaveBeenCalled()

    toast.options.onAutoClose!()
    // Sonner may still report a dismissal on its way out: nothing more is sent.
    toast.options.onDismiss!()
    await settled()

    expect(commit).toHaveBeenCalledTimes(1)
  })

  it("sends the write when the toast is swiped away", async () => {
    const { commit, toast } = queue()
    toast.options.onDismiss!()
    await settled()
    expect(commit).toHaveBeenCalledTimes(1)
  })

  it("sends nothing on Annuler, and brings the rows back", async () => {
    const onUndo = vi.fn()
    const { commit, toast } = queue({
      keys: ["document:a"],
      hide: true,
      undone: "Suppression annulée.",
      onUndo,
    })
    const { result } = renderHook(() => undo.useUndoState())
    expect(result.current.hidden.has("document:a")).toBe(true)

    act(() => toast.options.action!.onClick())
    await settled()

    expect(commit).not.toHaveBeenCalled()
    expect(onUndo).toHaveBeenCalledTimes(1)
    expect(result.current.hidden.has("document:a")).toBe(false)
    expect(result.current.pending.has("document:a")).toBe(false)
    expect(toasts.at(-1)!.message).toBe("Suppression annulée.")
  })

  it("brings the rows back when the write is refused", async () => {
    const { toast } = queue({
      keys: ["document:a"],
      hide: true,
      commit: vi.fn(async () => false),
    })
    const { result } = renderHook(() => undo.useUndoState())

    act(() => toast.options.onAutoClose!())
    await settled()

    expect(result.current.hidden.has("document:a")).toBe(false)
  })

  it("keeps a committed delete hidden, but no longer pending", async () => {
    const { toast } = queue({ keys: ["document:a"], hide: true })
    const { result } = renderHook(() => undo.useUndoState())

    act(() => toast.options.onAutoClose!())
    await settled()

    expect(result.current.hidden.has("document:a")).toBe(true)
    expect(result.current.pending.has("document:a")).toBe(false)
  })

  it("leaves a status change on screen while it waits", () => {
    queue({ keys: ["client:a"] })
    const { result } = renderHook(() => undo.useUndoState())
    expect(result.current.pending.has("client:a")).toBe(true)
    expect(result.current.hidden.has("client:a")).toBe(false)
  })

  it("drops a second write on records that already have one queued", () => {
    const first = queue({ keys: ["client:a"] })
    const second = undo.deferWrite({
      message: "Client archivé.",
      keys: ["client:a"],
      commit: vi.fn(async () => true),
    })

    expect(first.queued).toBe(true)
    expect(second).toBe(false)
    expect(toasts).toHaveLength(1)
  })

  it("sends the write after a ceiling when the toast is held open", async () => {
    vi.useFakeTimers()
    const { commit } = queue()

    // Hovering, or a hidden tab, pauses Sonner's own timer: nothing yet.
    vi.advanceTimersByTime(19_000)
    expect(commit).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1_000)
    await vi.runAllTimersAsync()

    expect(commit).toHaveBeenCalledTimes(1)
    // The toast, still up, is taken down: its "Annuler" means nothing now.
    expect(dismissed).toEqual([1])
  })

  it("sends queued writes when the page is left, and asks to confirm", async () => {
    let finish!: (committed: boolean) => void
    const commit = vi.fn(
      () => new Promise<boolean>((resolve) => (finish = resolve))
    )
    queue({ commit })

    const leaving = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(leaving)

    expect(commit).toHaveBeenCalledTimes(1)
    expect(leaving.defaultPrevented).toBe(true)
    expect(dismissed).toEqual([1])

    // Once the write is through, leaving is free again.
    await act(async () => finish(true))
    const later = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(later)
    expect(later.defaultPrevented).toBe(false)
  })
})

describe("useUndoVisible", () => {
  const a = { id: "a" }
  const b = { id: "b" }

  it("hides a deleted row, then forgets it once the page stops listing it", async () => {
    const { result, rerender } = renderHook(
      ({ rows }) => undo.useUndoVisible(rows, "member", undo.byId),
      { initialProps: { rows: [a, b] } }
    )

    const { toast } = queue({ keys: ["member:a"], hide: true })
    rerender({ rows: [a, b] })
    expect(result.current).toEqual([b])

    act(() => toast.options.onAutoClose!())
    await settled()

    // The refreshed page has not landed yet: the row stays hidden.
    rerender({ rows: [a, b] })
    expect(result.current).toEqual([b])

    // It has: the row is gone from the data, and its key with it…
    rerender({ rows: [b] })
    // …so a member added back under the same key shows again.
    rerender({ rows: [a, b] })
    expect(result.current).toEqual([a, b])
  })
})
