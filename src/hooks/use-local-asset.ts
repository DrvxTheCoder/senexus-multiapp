"use client"

import * as React from "react"

import { assetFrom, type AssetValue } from "@/components/forms/asset-field"

/**
 * An image field's value plus the object URL previewing a freshly chosen file.
 *
 * The URL is made when the file is picked and revoked when it is replaced or
 * cleared — in event handlers, not effects, so StrictMode's double mount can
 * never revoke a URL that is still on screen.
 */
export function useLocalAsset(initial: string | null) {
  const [state, setState] = React.useState<{
    value: AssetValue
    objectUrl: string | null
  }>(() => ({ value: assetFrom(initial), objectUrl: null }))

  function release() {
    if (state.objectUrl) URL.revokeObjectURL(state.objectUrl)
  }

  return {
    value: state.value,
    preview: state.objectUrl ?? state.value.url,
    pick(file: File) {
      release()
      setState({
        value: { ...state.value, file },
        objectUrl: URL.createObjectURL(file),
      })
    },
    set(value: AssetValue) {
      release()
      setState({ value, objectUrl: null })
    },
  }
}
