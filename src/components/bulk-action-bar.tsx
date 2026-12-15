"use client"

import * as React from "react"
import type { IconSvgElement } from "@hugeicons/react"

import {
  FloatingActionBar,
  FloatingBarLink,
  useLastCount,
  type FloatingAction,
} from "@/components/floating-action-bar"
import { formatNumber } from "@/lib/format"

export type BulkAction = {
  id: string
  label: string
  icon?: IconSvgElement
  /** Ochre treatment: the action is possible but some rows will be blocked. */
  warning?: boolean
  /** Red treatment: destructive. */
  danger?: boolean
  /** The bar's main action, in the paper button. */
  primary?: boolean
  pending?: boolean
  disabled?: boolean
  onRun: () => void
}

/**
 * §4.6 — the bulk bar, and §3.5's most important consequence.
 *
 * Selection is expressed as either a set of ids or "everything matching the
 * current query, minus these". That is why `selectAllMatching` exists: picking
 * 396 rows costs one boolean, not 396 ids in the browser and 396 ids on the
 * wire.
 *
 * Rendered on the shared floating bar; `noun` lets a screen say "3 pièces
 * sélectionnées" instead of the generic count.
 */
export function BulkActionBar({
  selectedCount,
  totalMatching,
  selectAllMatching,
  onSelectAllMatching,
  onClear,
  actions,
  label,
  noun,
}: {
  selectedCount: number
  totalMatching: number
  selectAllMatching: boolean
  onSelectAllMatching: () => void
  onClear: () => void
  actions: BulkAction[]
  /** Replaces the count entirely, e.g. "2 factures de X — 120 000 F". */
  label?: React.ReactNode
  /** Feminine noun, singular and plural: ["pièce", "pièces"]. */
  noun?: { one: string; many: string; feminine?: boolean }
}) {
  const count = useLastCount(selectedCount)
  const plural = count > 1 ? "s" : ""
  const agreement = (noun?.feminine ? "e" : "") + plural
  const canOfferAll = !selectAllMatching && totalMatching > selectedCount

  const floating: FloatingAction[] = actions.map((action) => ({
    id: action.id,
    label: action.label,
    icon: action.icon,
    onClick: action.onRun,
    pending: action.pending,
    disabled: action.disabled,
    variant: action.primary
      ? "primary"
      : action.danger
        ? "danger"
        : action.warning
          ? "warning"
          : "default",
  }))

  return (
    <FloatingActionBar
      open={selectedCount > 0}
      ariaLabel="Actions groupées"
      label={
        label ?? (
          <span>
            <b className="num">{formatNumber(count)}</b>{" "}
            {noun ? `${count > 1 ? noun.many : noun.one} ` : ""}
            sélectionné{agreement}
          </span>
        )
      }
      extra={
        canOfferAll ? (
          <FloatingBarLink onClick={onSelectAllMatching}>
            Tout sélectionner ({formatNumber(totalMatching)})
          </FloatingBarLink>
        ) : null
      }
      actions={floating}
      onDismiss={onClear}
      dismissLabel="Annuler la sélection"
    />
  )
}
