"use client"

import * as React from "react"
import { useSearchParams } from "next/navigation"

/**
 * A link that opens a list page with its "create" dialog already open:
 * `/hr/contracts?nouveau=1`, or `?nouveau=CDI&employe=<id>` to prefill.
 *
 * Read once, as the initial value of the page's dialog state, so the dialog is
 * open on the first render rather than flashing in after an effect. The
 * parameters are then removed from the address bar without a navigation, so a
 * reload or a shared link does not reopen the dialog. `nouveau` carries the
 * contract type rather than `type`, which the contracts list already uses as
 * a filter.
 */
export type CreateIntent = { type?: string; employeeId?: string }

export function useCreateIntent(): CreateIntent | null {
  const searchParams = useSearchParams()
  const [intent] = React.useState<CreateIntent | null>(() => {
    const raw = searchParams.get("nouveau")
    if (!raw) return null
    return {
      type: raw === "1" ? undefined : raw,
      employeeId: searchParams.get("employe") ?? undefined,
    }
  })

  React.useEffect(() => {
    if (!intent) return
    const url = new URL(window.location.href)
    url.searchParams.delete("nouveau")
    url.searchParams.delete("employe")
    window.history.replaceState(window.history.state, "", url)
  }, [intent])

  return intent
}
