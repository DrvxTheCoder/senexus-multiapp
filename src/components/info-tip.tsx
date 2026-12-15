"use client"

import * as React from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { InformationCircleIcon } from "@hugeicons/core-free-icons"

import { cn } from "@/lib/utils"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"

/**
 * The "🛈" next to a label: secondary explanation kept off the surface and
 * shown on hover or tap. On-screen copy states the fact; the why lives here.
 */
export function InfoTip({
  children,
  title,
  label = "Plus d'informations",
  side = "top",
  className,
}: {
  children: React.ReactNode
  title?: React.ReactNode
  label?: string
  side?: "top" | "bottom" | "left" | "right"
  className?: string
}) {
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        delay={150}
        aria-label={label}
        className={cn(
          "inline-grid size-4 shrink-0 place-items-center rounded-full align-[-3px] text-ink-3 transition-colors hover:text-ink data-popup-open:text-ink",
          className
        )}
      >
        <HugeiconsIcon icon={InformationCircleIcon} className="size-3.5" />
      </PopoverTrigger>
      <PopoverContent side={side} className="w-64 text-[12.5px]">
        {title ? <PopoverTitle>{title}</PopoverTitle> : null}
        <PopoverDescription className="leading-relaxed">{children}</PopoverDescription>
      </PopoverContent>
    </Popover>
  )
}
