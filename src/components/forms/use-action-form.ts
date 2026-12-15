"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import type { FieldValues, UseFormReturn, Path } from "react-hook-form"

import type { ActionResult } from "@/lib/forms/action-result"
import { notify, SAVED } from "@/lib/toast"
import { deferWrite } from "@/lib/undo"
import { UNEXPECTED, type Undo } from "./use-action"

type ImmediateOptions<TOut> = {
  /** Shown after a successful submit, inline and as a toast. */
  success?: string
  /**
   * Shown while the submit is in flight, replaced in place by the outcome.
   * Only for work the user waits on — an upload, an import. Leave unset for
   * an ordinary dialog save, where the button spinner already says it.
   */
  loading?: string
  /** `false` silences the toasts; the inline message is unaffected. */
  toast?: boolean
  onSuccess?: (data: TOut) => void
  undo?: undefined
}

type UndoableOptions = {
  /** The success toast carrying "Annuler", shown as soon as the form is valid. */
  success: string
  undo: Undo
  /**
   * Runs as soon as the write is queued — close the dialog here. Whatever the
   * page needs afterwards comes from the `router.refresh()` this hook makes
   * once the write commits.
   */
  onSuccess?: () => void
}

/**
 * Joins a react-hook-form to a server action.
 *
 * The point is that **server-side field errors land on the right inputs**.
 * Client validation catches shape; only the server can catch "that email is
 * already taken" or "your current password is wrong", and those must appear
 * under the field rather than as a detached banner. `defineAction` returns
 * `fieldErrors` keyed by field name precisely so this hook can replay them into
 * the form.
 *
 * Anything the server could not attribute to a field becomes the form-level
 * message.
 *
 * Toasts are emitted here rather than at each call site, so every form in the
 * application reports the same way for free. The division of labour matters:
 * a **field** error stays on its field and raises no toast — the input is
 * already marked and the eye is already there — while a form-level failure
 * gets both the inline banner and a toast, because the dialog that caused it
 * may well have closed by the time the server answered.
 *
 * A destructive form — a termination, a rejection with its reason — passes
 * `undo`: once the fields are valid the dialog closes, the success toast
 * offers "Annuler", and the write goes when the toast does. By then there is
 * no field left to mark, so a refusal is a toast. Anything the client can
 * check — a typed confirmation, say — belongs in the resolver, where it still
 * stops the dialog from closing.
 */
export function useActionForm<TValues extends FieldValues, TOut>(
  form: UseFormReturn<TValues>,
  action: (input: TValues) => Promise<ActionResult<TOut>>,
  options: UndoableOptions
): FormControls
export function useActionForm<TValues extends FieldValues, TOut>(
  form: UseFormReturn<TValues>,
  action: (input: TValues) => Promise<ActionResult<TOut>>,
  options?: ImmediateOptions<TOut>
): FormControls
export function useActionForm<TValues extends FieldValues, TOut>(
  form: UseFormReturn<TValues>,
  action: (input: TValues) => Promise<ActionResult<TOut>>,
  options: ImmediateOptions<TOut> | UndoableOptions = {}
): FormControls {
  const router = useRouter()
  const [pending, startTransition] = React.useTransition()
  const [state, setState] = React.useState<{
    message: string
    tone: "error" | "success"
  } | null>(null)

  const submit = form.handleSubmit(
    (values) => {
      setState(null)

      if (options.undo) {
        const { success, undo, onSuccess } = options
        deferWrite({
          message: success,
          keys: undo.keys,
          hide: undo.hide,
          undone: undo.undone,
          onUndo: undo.onUndo,
          commit: async () => {
            let result: ActionResult<TOut>
            try {
              result = await action(values)
            } catch {
              notify.error(UNEXPECTED)
              return false
            }
            if (!result.ok) {
              // The dialog is gone: a field error has no input left to sit
              // under, so the field's own sentence says it, being the more
              // precise of the two.
              const field = Object.values(result.fieldErrors ?? {}).flat()[0]
              notify.error(field ?? result.message)
              return false
            }
            router.refresh()
            undo.onCommitted?.()
            return true
          },
        })
        onSuccess?.()
        return
      }

      const immediate = options
      const speaks = immediate.toast !== false
      const toastId =
        speaks && immediate.loading ? notify.loading(immediate.loading) : undefined

      startTransition(async () => {
        let result: ActionResult<TOut>
        try {
          result = await action(values)
        } catch {
          // A crash or a dropped round trip, not a refused mutation. The server
          // has already logged whatever it was.
          setState({ message: UNEXPECTED, tone: "error" })
          if (speaks) notify.error(UNEXPECTED, { id: toastId })
          return
        }

        if (result.ok) {
          if (immediate.success) {
            setState({ message: immediate.success, tone: "success" })
          }
          if (speaks) notify.success(immediate.success ?? SAVED, { id: toastId })
          immediate.onSuccess?.(result.data)
          return
        }

        let attributed = false
        for (const [field, messages] of Object.entries(result.fieldErrors ?? {})) {
          const first = messages[0]
          if (!first) continue
          form.setError(field as Path<TValues>, { type: "server", message: first })
          attributed = true
        }

        setState({ message: result.message, tone: "error" })

        // A field error is already visible on the field it belongs to; toasting
        // it as well would say the same thing twice, in two places. The id guard
        // matters: `dismiss()` with no argument clears *every* toast on screen,
        // including ones this form never raised.
        if (speaks) {
          if (!attributed) notify.error(result.message, { id: toastId })
          else if (toastId !== undefined) notify.dismiss(toastId)
        }
      })
    },
    // Without this, a client-side validation failure returns from
    // `handleSubmit` having called nothing and said nothing: the action never
    // runs, no banner appears, and the save button reads as broken. That is
    // exactly how it presents when the offending field is one the user never
    // touched — a default seeded from a record that the schema refuses.
    (errors) => {
      const count = Object.keys(errors).length
      setState({
        message:
          count === 1
            ? "Un champ est invalide. Corrigez-le avant d'enregistrer."
            : `${count} champs sont invalides. Corrigez-les avant d'enregistrer.`,
        tone: "error",
      })
    }
  )

  return {
    submit,
    pending,
    message: state?.message ?? null,
    tone: state?.tone ?? ("error" as const),
    reset: () => setState(null),
  }
}

type FormControls = {
  submit: (event?: React.BaseSyntheticEvent) => Promise<void>
  pending: boolean
  message: string | null
  tone: "error" | "success"
  reset: () => void
}
