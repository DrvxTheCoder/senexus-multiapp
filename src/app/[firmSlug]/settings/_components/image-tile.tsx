"use client"

import * as React from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Alert02Icon, CloudUploadIcon } from "@hugeicons/core-free-icons"

import { Button } from "@/components/ui/button"
import type { useLocalAsset } from "@/hooks/use-local-asset"
import { cn } from "@/lib/utils"

const MB = 1024 * 1024
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"]
const IMAGE_MAX = 5 * MB

export const CHECKERBOARD: React.CSSProperties = {
  backgroundColor: "#fff",
  backgroundImage:
    "linear-gradient(45deg,#ecebe6 25%,transparent 25%),linear-gradient(-45deg,#ecebe6 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#ecebe6 75%),linear-gradient(-45deg,transparent 75%,#ecebe6 75%)",
  backgroundSize: "14px 14px",
  backgroundPosition: "0 0,0 7px,7px -7px,-7px 0",
}

/** One uploader, three uses: equal tiles, the same states, the same captions. */
export function ImageTile({
  id,
  title,
  usage,
  spec,
  asset,
}: {
  id: string
  title: string
  usage: string
  spec: string
  asset: ReturnType<typeof useLocalAsset>
}) {
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [dragging, setDragging] = React.useState(false)

  function accept(file: File | undefined) {
    if (!file) return
    if (!IMAGE_TYPES.includes(file.type)) {
      setError("Format non pris en charge. Utilisez PNG, JPEG ou WebP.")
      return
    }
    if (file.size > IMAGE_MAX) {
      setError(
        `Fichier trop lourd (${(file.size / MB).toFixed(1).replace(".", ",")} Mo). Maximum 5 Mo.`
      )
      return
    }
    setError(null)
    asset.pick(file)
  }

  const open = () => inputRef.current?.click()
  const preview = asset.preview

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <span className="text-sm font-medium" id={`${id}-title`}>
        {title}
      </span>
      <input
        ref={inputRef}
        type="file"
        accept={IMAGE_TYPES.join(",")}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          accept(event.target.files?.[0])
          event.target.value = ""
        }}
      />

      {preview ? (
        <div
          className="flex h-32 items-center justify-center rounded-lg border p-2.5"
          style={CHECKERBOARD}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- object URL or Zipline host from env */}
          <img
            src={preview}
            alt={`Aperçu : ${title}`}
            className="max-h-full max-w-full object-contain"
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={open}
          onDragEnter={(event) => {
            event.preventDefault()
            setDragging(true)
          }}
          onDragOver={(event) => {
            event.preventDefault()
            setDragging(true)
          }}
          onDragLeave={(event) => {
            event.preventDefault()
            setDragging(false)
          }}
          onDrop={(event) => {
            event.preventDefault()
            setDragging(false)
            accept(event.dataTransfer.files?.[0])
          }}
          aria-labelledby={`${id}-title`}
          aria-describedby={`${id}-hint`}
          className={cn(
            "flex h-32 flex-col items-center justify-center gap-1 rounded-lg border-[1.5px] border-dashed bg-muted/40 p-3 text-center transition-colors hover:border-primary hover:bg-primary/5 focus-visible:border-ring focus-visible:outline-none",
            dragging && "border-primary bg-primary/5"
          )}
        >
          <HugeiconsIcon
            icon={CloudUploadIcon}
            className="size-5 text-primary"
          />
          <span className="text-sm font-medium">Glissez une image</span>
          <span className="text-xs text-muted-foreground">
            ou parcourez vos fichiers
          </span>
        </button>
      )}

      {preview ? (
        <div className="flex gap-1">
          <Button type="button" variant="ghost" size="sm" onClick={open}>
            Remplacer
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => {
              asset.set({ url: null, file: null })
              setError(null)
            }}
          >
            Supprimer
          </Button>
        </div>
      ) : null}

      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        {usage}
        <br />
        {spec}
      </p>
      {error ? (
        <p
          role="alert"
          className="flex items-center gap-1.5 text-xs text-destructive"
        >
          <HugeiconsIcon icon={Alert02Icon} className="size-3.5" />
          {error}
        </p>
      ) : null}
    </div>
  )
}
