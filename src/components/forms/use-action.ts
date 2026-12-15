"use client"

import * as React from "react"
import { useRouter } from "next/navigation"

import type { ActionResult } from "@/lib/forms/action-result"
import { notify, SAVED } from "@/lib/toast"
import { deferWrite } from "@/lib/undo"

/** What a crash or a dropped round trip says, in place of a refusal. */
export const UNEXPECTED = "Une erreur inattendue est survenue. Réessayez."

type Failure<TOut> = Extract<ActionResult<TOut>, { ok: false }>

/**
 * A destructive write held behind an "Annuler" toast — see `@/lib/undo`.
 */
export type Undo = {
  /**
   * The records the write touches, as `kind:id` (`document:${id}`). Built
   * from what the caller already holds — server actions take `unknown`, so
   * the input has no shape to read them from.
   */
  keys?: readonly string[]
  /** Take those records off the screen at once: for a delete. */
  hide?: boolean
  /** Said once "Annuler" is clicked. Defaults to "Action annulée." */
  undone?: string
  onUndo?: () => void
  /** The write went through — for what must follow it, not the click. */
  onCommitted?: () => void
}

type ImmediateOptions<TInput, TOut> = {
  /**
   * Toast on success. `false` stays silent — for the rare chained step.
   *
   * The callback receives the input as well as the result, because several
   * messages depend on what was *asked for* rather than what came back: one
   * action both attaches and detaches a document, and only the input says
   * which just happened.
   */
  success?: string | ((data: TOut, input: TInput) => string) | false
  /**
   * Shown while the action runs, and replaced in place by the success or
   * error toast. Only worth setting for work the user waits on — an upload,
   * an import, a bulk write. A fast row action should not flash a spinner.
   */
  loading?: string
  onSuccess?: (data: TOut) => void
  onError?: (result: Failure<TOut>) => void
  /** `router.refresh()` once the write commits. Defaults to true. */
  refresh?: boolean
  undo?: undefined
}

type UndoableOptions<TOut> = {
  /**
   * The success toast, shown as soon as the user confirms: it is the one
   * carrying "Annuler". Nothing has come back yet, so it says what was asked.
   */
  success: string
  undo: Undo
  /**
   * Runs as soon as the write is queued, so a confirm dialog closes at once.
   * The write itself is still five seconds away.
   */
  onSuccess?: () => void
  /** The write, once sent, was refused. Its toast has already said why. */
  onError?: (result: Failure<TOut>) => void
  /** `router.refresh()` once the write commits. Defaults to true. */
  refresh?: boolean
}

/**
 * `useActionForm` for the mutations that have no form.
 *
 * Archiving a client, verifying a document, deleting a piece, running a bulk
 * renewal — none of those carry fields, so none of them need react-hook-form.
 * What they *do* need is the same four things, which were previously written by
 * hand at every call site and drifted:
 *
 *   1. a pending flag, inside a transition, so the button can disable itself;
 *   2. `router.refresh()` after the write commits, not before;
 *   3. a toast on both outcomes;
 *   4. the failure kept in local state too, so a dialog can still render it
 *      inline next to the button that caused it.
 *
 * The result contract does the work: `defineAction` never throws for a user
 * error, so there is nothing to catch here and no way for a Prisma message to
 * reach a toast. A genuine bug still rejects the promise, and that is caught
 * and reported as one sentence rather than an unhandled rejection.
 *
 * A destructive action passes `undo`: the write then waits behind the success
 * toast's "Annuler" and goes only when the toast closes. `pending` stays false
 * through the wait — the dialog has closed, and the next confirm should not
 * open on a spinner — and a failure arrives as a toast alone.
 */
export function useAction<TInput, TOut>(
  action: (input: TInput) => Promise<ActionResult<TOut>>,
  options: UndoableOptions<TOut>
): ActionControls<TInput>
export function useAction<TInput, TOut>(
  action: (input: TInput) => Promise<ActionResult<TOut>>,
  options?: ImmediateOptions<TInput, TOut>
): ActionControls<TInput>
export function useAction<TInput, TOut>(
  action: (input: TInput) => Promise<ActionResult<TOut>>,
  options: ImmediateOptions<TInput, TOut> | UndoableOptions<TOut> = {}
): ActionControls<TInput> {
  const router = useRouter()
  const [pending, startTransition] = React.useTransition()
  const [error, setError] = React.useState<string | null>(null)

  // A plain function, deliberately. `options` is a fresh object literal on
  // every render, so a `useCallback` over it would be rebuilt anyway, and
  // holding it in a ref would mean writing that ref during render — which the
  // React Compiler rejects, rightly. The compiler memoises what is worth it.
  function run(input: TInput) {
    setError(null)

    if (options.undo) {
      const { success, undo, onSuccess, onError, refresh } = options
      deferWrite({
        message: success,
        keys: undo.keys,
        hide: undo.hide,
        undone: undo.undone,
        onUndo: undo.onUndo,
        commit: async () => {
          let result: ActionResult<TOut>
          try {
            result = await action(input)
          } catch {
            notify.error(UNEXPECTED)
            return false
          }
          if (!result.ok) {
            notify.error(result.message)
            onError?.(result)
            return false
          }
          if (refresh !== false) router.refresh()
          undo.onCommitted?.()
          return true
        },
      })
      onSuccess?.()
      return
    }

    const immediate = options
    const toastId = immediate.loading ? notify.loading(immediate.loading) : undefined

    startTransition(async () => {
      let result: ActionResult<TOut>
      try {
        result = await action(input)
      } catch {
        // Not a refused mutation — a crash, a dropped connection, a failed
        // server-action round trip. Say so plainly; the server already logged
        // whatever it was.
        setError(UNEXPECTED)
        notify.error(UNEXPECTED, { id: toastId })
        return
      }

      if (!result.ok) {
        setError(result.message)
        notify.error(result.message, { id: toastId })
        immediate.onError?.(result)
        return
      }

      if (immediate.success !== false) {
        const message =
          typeof immediate.success === "function"
            ? immediate.success(result.data, input)
            : (immediate.success ?? SAVED)
        notify.success(message, { id: toastId })
      } else if (toastId !== undefined) {
        notify.dismiss(toastId)
      }

      immediate.onSuccess?.(result.data)
      if (immediate.refresh !== false) router.refresh()
    })
  }

  return {
    run,
    pending,
    error,
    reset: () => setError(null),
  }
}

type ActionControls<TInput> = {
  run: (input: TInput) => void
  pending: boolean
  error: string | null
  reset: () => void
}
