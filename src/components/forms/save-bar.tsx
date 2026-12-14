"use client"

import { Spinner } from "@/components/spinner"
import { cn } from "@/lib/utils"

/**
 * Pinned to the bottom of the page's scroll area, centred on the content.
 *
 * `mt-auto` pushes it to the bottom of a page column that is a full-height
 * flex column, so on a short page it still sits at the bottom of the window
 * rather than right under the last card; `sticky bottom-0` keeps it there on
 * a long one. Its own height doubles as the page's bottom padding, so the
 * last card is never hidden behind it. `inert` while hidden keeps its buttons
 * out of the tab order.
 *
 * The parent must be a `flex flex-col` that fills the scroll container.
 */
export function SaveBar({
  changes,
  visible,
  pending,
  onCancel,
  formId,
}: {
  changes: number
  visible: boolean
  pending: boolean
  onCancel: () => void
  /** The form the Enregistrer button submits — the bar lives outside it. */
  formId: string
}) {
  const label =
    changes > 1
      ? `${changes} modifications non enregistrées`
      : "1 modification non enregistrée"

  return (
    <div className="pointer-events-none sticky bottom-0 z-20 mt-auto flex shrink-0 justify-center pt-6 pb-5">
      <div
        role="region"
        aria-label="Modifications non enregistrées"
        inert={!visible}
        className={cn(
          "flex shrink-0 items-center gap-3 rounded-xl bg-ink py-2 pr-2 pl-4 text-paper shadow-[0_10px_30px_rgba(20,18,10,0.28)] transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
          visible
            ? "pointer-events-auto opacity-100"
            : "translate-y-4 opacity-0"
        )}
      >
        <span className="flex items-center gap-2 text-[13px] whitespace-nowrap">
          <span aria-hidden className="size-2 shrink-0 rounded-full bg-signal" />
          {pending ? "Enregistrement…" : label}
        </span>
        <button
          type="button"
          onClick={onCancel}
          disabled={pending}
          className="inline-flex h-8 shrink-0 items-center rounded-[7px] px-3 text-[13px] font-medium whitespace-nowrap text-paper/85 transition-colors hover:bg-paper/10 disabled:opacity-50"
        >
          Annuler
        </button>
        <button
          type="submit"
          form={formId}
          disabled={pending}
          className="inline-flex h-8 shrink-0 items-center gap-2 rounded-[7px] whitespace-nowrap bg-paper px-3 text-[13px] font-medium text-ink transition-opacity hover:opacity-90 disabled:opacity-60"
        >
          Enregistrer
          {pending ? <Spinner /> : null}
        </button>
      </div>
    </div>
  )
}

