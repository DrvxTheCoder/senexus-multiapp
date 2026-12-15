"use client"

import * as React from "react"

import { notify } from "@/lib/toast"

/**
 * Destructive writes, held back for a moment behind an "Annuler" toast.
 *
 * The schema is shared with the legacy application and frozen, so a deleted
 * row cannot be brought back: there is no `deletedAt` to clear, and a deleted
 * file is gone from Zipline. Undo therefore works the other way round —
 * nothing is written until the toast has gone. The user confirms, the success
 * toast offers "Annuler" for five seconds, and only when it closes without
 * that click does the server action run. "Annuler" simply never sends it.
 *
 * Three consequences shape the code below:
 *
 *   - The queue lives at module level, not in a component. The dialog that
 *     asked for the write has closed by then, and the user may navigate before
 *     the five seconds are up; the toaster sits in the root layout and
 *     survives that, so the write must too.
 *   - Sonner pauses its timer while the toast is hovered or the tab is hidden.
 *     Right for hover — the pointer is on its way to "Annuler" — less so for a
 *     tab left in the background, so a ceiling sends the write regardless.
 *   - Leaving the page closes every toast, so it sends every queued write, and
 *     asks the browser to confirm the exit: that prompt keeps the page alive
 *     while the requests go out.
 */

/** How long the "Annuler" toast stays up — and so how long the write waits. */
export const UNDO_WINDOW_MS = 5_000

/** However long hover or a hidden tab holds the toast, the write goes by then. */
const UNDO_CEILING_MS = 20_000

type UndoState = {
  /** Records with a write queued or on its way to the server. */
  pending: ReadonlySet<string>
  /** Records a delete has taken off the screen: queued, in flight, or done. */
  hidden: ReadonlySet<string>
}

const EMPTY: UndoState = { pending: new Set(), hidden: new Set() }

let state: UndoState = EMPTY
const listeners = new Set<() => void>()
/** Hidden keys whose delete went through, until the page stops listing them. */
const committed = new Set<string>()

/** Each queued write's way of ending: sent, or taken back. */
type Settle = (how: "commit" | "undo", by: "toast" | "us") => void
const queued = new Set<Settle>()
let inFlight = 0
let guarding = false

function update(change: (pending: Set<string>, hidden: Set<string>) => void) {
  const pending = new Set(state.pending)
  const hidden = new Set(state.hidden)
  change(pending, hidden)
  state = { pending, hidden }
  for (const listener of listeners) listener()
}

function release(keys: readonly string[], reveal: boolean) {
  if (keys.length === 0) return
  update((pending, hidden) => {
    for (const key of keys) {
      pending.delete(key)
      if (reveal) hidden.delete(key)
    }
  })
}

function onLeave(event: BeforeUnloadEvent) {
  for (const settle of [...queued]) settle("commit", "us")
  event.preventDefault()
  // What older Safari and Firefox read instead of `preventDefault()`.
  event.returnValue = true
}

function guard() {
  const busy = queued.size > 0 || inFlight > 0
  if (busy === guarding) return
  guarding = busy
  if (busy) window.addEventListener("beforeunload", onLeave)
  else window.removeEventListener("beforeunload", onLeave)
}

/**
 * Shows `message` as a success toast with "Annuler", and runs `commit` once
 * the toast closes without it. Returns false, doing nothing, when one of
 * `keys` already has a write queued or has been deleted — a double click.
 */
export function deferWrite(write: {
  message: string
  /** The records the write touches, as `kind:id`. */
  keys?: readonly string[]
  /**
   * Takes those records off the screen straight away — lists filter on
   * `useUndoState().hidden`. For a delete; a status change leaves its row in
   * place, and the page shows the new status once the write is through.
   */
  hide?: boolean
  /**
   * Sends the write. Resolves true once it is committed, false if it was
   * refused — having said why: the dialog is long closed, so a toast it is.
   */
  commit: () => Promise<boolean>
  /** Said once "Annuler" is clicked. */
  undone?: string
  onUndo?: () => void
}): boolean {
  const keys = write.keys ?? []
  if (keys.some((key) => state.pending.has(key) || state.hidden.has(key))) {
    return false
  }

  update((pending, hidden) => {
    for (const key of keys) {
      pending.add(key)
      if (write.hide) hidden.add(key)
    }
  })

  let settled = false

  const settle: Settle = (how, by) => {
    if (settled) return
    settled = true
    clearTimeout(ceiling)
    queued.delete(settle)
    // When Sonner calls, the toast is already on its way out. When the
    // ceiling or a page leave decides, it is still up, offering an "Annuler"
    // that would no longer mean anything.
    if (by === "us") notify.dismiss(toastId)

    if (how === "undo") {
      release(keys, true)
      guard()
      write.onUndo?.()
      notify.success(write.undone ?? "Action annulée.", { duration: 3000 })
      return
    }

    inFlight += 1
    void write
      .commit()
      .catch(() => false)
      .then((done) => {
        inFlight -= 1
        // A refused write brings its rows back. A committed delete keeps them
        // hidden until the refreshed page stops listing them — showing them
        // again in between would only make them flicker.
        if (done && write.hide) for (const key of keys) committed.add(key)
        release(keys, !done)
        guard()
      })
  }

  const toastId = notify.success(write.message, {
    duration: UNDO_WINDOW_MS,
    countdown: true,
    action: { label: "Annuler", onClick: () => settle("undo", "toast") },
    onAutoClose: () => settle("commit", "toast"),
    onDismiss: () => settle("commit", "toast"),
  })
  const ceiling = setTimeout(() => settle("commit", "us"), UNDO_CEILING_MS)

  queued.add(settle)
  guard()
  return true
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Which records have a write waiting, and which a delete has removed. */
export function useUndoState(): UndoState {
  return React.useSyncExternalStore(
    subscribe,
    () => state,
    () => EMPTY
  )
}

/**
 * `rows` less those a delete has taken off the screen, each row named
 * `${kind}:${idOf(row)}` as in the write's `keys`.
 *
 * Once the server stops sending a row whose delete went through, its key is
 * forgotten: a record that comes back under the same key — a member removed,
 * then added again — must show.
 */
export const byId = (row: { id: string }) => row.id

export function useUndoVisible<T>(
  rows: readonly T[],
  kind: string,
  idOf: (row: T) => string
): T[] {
  const { hidden } = useUndoState()

  React.useEffect(() => {
    const prefix = `${kind}:`
    const listed = new Set(rows.map((row) => prefix + idOf(row)))
    const gone = [...committed].filter(
      (key) => key.startsWith(prefix) && !listed.has(key)
    )
    if (gone.length === 0) return
    for (const key of gone) committed.delete(key)
    update((_pending, hiddenKeys) => {
      for (const key of gone) hiddenKeys.delete(key)
    })
  }, [rows, kind, idOf])

  return rows.filter((row) => !hidden.has(`${kind}:${idOf(row)}`))
}
