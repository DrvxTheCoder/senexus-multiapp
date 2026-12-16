import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * A titled group of fields inside a long dialog form ("Contrat", "Période",
 * "Poste et rémunération"). Groups are separated by the parent's dividers, so
 * the title is a small caps label rather than a heading that competes with the
 * dialog's own.
 */
export function FormSection({
  title,
  aside,
  children,
  className,
}: {
  title?: string
  /** A short note on the title's right, such as what the section creates. */
  aside?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <section className={cn("space-y-3 py-4 first:pt-1", className)}>
      {title ? (
        <div className="flex items-baseline gap-3">
          <h3 className="text-[10.5px] font-medium tracking-[0.07em] text-ink-3 uppercase">
            {title}
          </h3>
          {aside ? (
            <p className="ml-auto text-[11.5px] text-ink-3">{aside}</p>
          ) : null}
        </div>
      ) : null}
      {children}
    </section>
  )
}
