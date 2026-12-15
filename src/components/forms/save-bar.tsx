"use client"

import { FloatingActionBar } from "@/components/floating-action-bar"

/**
 * Unsaved changes, on the shared floating bar.
 *
 * The bar itself is fixed and centred on the content area; what stays in the
 * page is a spacer the bar's height, so the last card can always scroll clear
 * of it.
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
  const label = pending
    ? "Enregistrement…"
    : changes > 1
      ? `${changes} modifications non enregistrées`
      : "1 modification non enregistrée"

  return (
    <>
      <div aria-hidden className="h-20 shrink-0" />
      <FloatingActionBar
        open={visible}
        ariaLabel="Modifications non enregistrées"
        dot="signal"
        label={label}
        actions={[
          {
            id: "cancel",
            label: "Annuler",
            variant: "ghost",
            onClick: onCancel,
            disabled: pending,
          },
          {
            id: "save",
            label: "Enregistrer",
            variant: "primary",
            type: "submit",
            form: formId,
            pending,
          },
        ]}
      />
    </>
  )
}
