"use client"

import * as React from "react"

import type { CeilingPreview } from "@/lib/contract-period"
import type { ContractFormCatalog } from "@/lib/conventions"
import {
  loadContractFormCatalog,
  previewInterimCeiling,
} from "@/server/actions/contract-form"

/**
 * The conventions catalogue and the firm's suggestions, fetched the first time
 * a contract or employee form opens and kept for the rest of the visit: the
 * catalogue only changes with a deployment, and the firm's own suggestions are
 * refreshed after a save (`invalidateContractCatalog`).
 */
const catalogs = new Map<string, Promise<ContractFormCatalog>>()

function fetchCatalog(firmSlug: string): Promise<ContractFormCatalog> {
  let pending = catalogs.get(firmSlug)
  if (!pending) {
    pending = loadContractFormCatalog(firmSlug).catch((error: unknown) => {
      catalogs.delete(firmSlug)
      throw error
    })
    catalogs.set(firmSlug, pending)
  }
  return pending
}

/** After a save: the next form sees the positions and conventions just used. */
export function invalidateContractCatalog(firmSlug: string) {
  catalogs.delete(firmSlug)
}

export function useContractCatalog(firmSlug: string): {
  catalog: ContractFormCatalog | null
  failed: boolean
} {
  const [state, setState] = React.useState<{
    catalog: ContractFormCatalog | null
    failed: boolean
  }>({ catalog: null, failed: false })

  React.useEffect(() => {
    let live = true
    fetchCatalog(firmSlug).then(
      (catalog) => {
        if (live) setState({ catalog, failed: false })
      },
      () => {
        if (live) setState({ catalog: null, failed: true })
      }
    )
    return () => {
      live = false
    }
  }, [firmSlug])

  return state
}

export type { CeilingPreview }

/**
 * Where an employee stands against the interim ceiling, from the same
 * computation the contract write runs. Re-asked when the employee changes; the
 * answer for each employee is kept while the form is open, so going back and
 * forth between two people does not refetch.
 */
export function useInterimPreview(
  firmSlug: string,
  employeeId: string,
  excludeContractId: string | undefined
): { preview: CeilingPreview | null; loading: boolean } {
  const cache = React.useRef(new Map<string, CeilingPreview | null>())
  const [answers, setAnswers] = React.useState<
    Record<string, CeilingPreview | null>
  >({})

  React.useEffect(() => {
    if (!employeeId || cache.current.has(employeeId)) return
    let live = true
    previewInterimCeiling(firmSlug, employeeId, excludeContractId).then(
      (preview) => {
        cache.current.set(employeeId, preview)
        if (live)
          setAnswers((previous) => ({ ...previous, [employeeId]: preview }))
      },
      () => {
        // No preview: the form still submits and the server still checks.
        if (live)
          setAnswers((previous) => ({ ...previous, [employeeId]: null }))
      }
    )
    return () => {
      live = false
    }
  }, [firmSlug, employeeId, excludeContractId])

  if (!employeeId) return { preview: null, loading: false }
  const known = employeeId in answers
  return { preview: known ? answers[employeeId] : null, loading: !known }
}
