"use client"

import * as React from "react"
import { createPortal } from "react-dom"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import { Cancel01Icon } from "@hugeicons/core-free-icons"

import { Spinner } from "@/components/spinner"
import { cn } from "@/lib/utils"

/**
 * §4.6 — the one floating bar: unsaved changes, bulk selections, anything that
 * is "pending a decision" about the page as a whole.
 *
 * Fixed to the bottom of the window and centred on `#main`, the content area
 * beside the sidebar, not on the page's own column — so it lands in the same
 * place on every screen, and follows the sidebar when it collapses. Without a
 * `#main` (admin, auth) it centres on the window.
 *
 * It stays mounted while closed so it can slide out; `inert` keeps the hidden
 * buttons out of the tab order.
 */

export type FloatingAction = {
  id: string
  label: React.ReactNode
  icon?: IconSvgElement
  /**
   * primary — the paper button, one per bar at most;
   * warning — possible, but some rows will be blocked (ochre);
   * danger  — destructive;
   * default / ghost — secondary.
   */
  variant?: "primary" | "default" | "ghost" | "warning" | "danger"
  onClick?: () => void
  /** For a submit button that lives outside its form. */
  type?: "button" | "submit"
  form?: string
  disabled?: boolean
  pending?: boolean
}

const VARIANT: Record<NonNullable<FloatingAction["variant"]>, string> = {
  primary: "bg-paper text-ink hover:opacity-90",
  // In dark mode the bar itself turns light (bg-ink), so a 10% paper wash
  // reads as a washed-out grey: give the button the solid dark paper instead.
  default:
    "bg-paper/10 text-paper hover:bg-paper/[0.16] dark:bg-paper dark:text-ink dark:hover:bg-paper/85",
  ghost: "text-paper/80 hover:bg-paper/10 hover:text-paper",
  warning: "bg-signal/25 text-paper hover:bg-signal/35",
  danger: "bg-alert/25 text-paper hover:bg-alert/40",
}

const noopSubscribe = () => () => {}

/**
 * Keeps the last non-zero count while a bar slides out, so it never reads
 * "0 sélectionné" on its way down.
 */
export function useLastCount(count: number) {
  const [last, setLast] = React.useState(count)
  if (count > 0 && count !== last) setLast(count)
  return count > 0 ? count : last
}

function useMainCentre() {
  const [centre, setCentre] = React.useState<number | null>(null)

  React.useEffect(() => {
    const main = document.getElementById("main")
    if (!main) return
    const measure = () => {
      const rect = main.getBoundingClientRect()
      setCentre(rect.left + rect.width / 2)
    }
    // Fires once on observe, then whenever the sidebar resizes `#main`.
    const observer = new ResizeObserver(measure)
    observer.observe(main)
    window.addEventListener("resize", measure)
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", measure)
    }
  }, [])

  return centre
}

export function FloatingActionBar({
  open,
  label,
  dot,
  extra,
  actions,
  onDismiss,
  dismissLabel = "Fermer",
  ariaLabel,
}: {
  open: boolean
  label: React.ReactNode
  /** A coloured dot before the label — `signal` for unsaved changes. */
  dot?: "signal" | "brand"
  /** Inline secondary control after the label, e.g. "Tout sélectionner (396)". */
  extra?: React.ReactNode
  actions: FloatingAction[]
  /** Shows a trailing × — clearing a selection. */
  onDismiss?: () => void
  dismissLabel?: string
  ariaLabel: string
}) {
  const centre = useMainCentre()
  // Portals need `document`; false on the server, true once hydrated.
  const mounted = React.useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false
  )

  if (!mounted) return null

  return createPortal(
    <div
      className="pointer-events-none fixed bottom-5 z-40 -translate-x-1/2"
      style={{ left: centre ?? "50%" }}
    >
      <div
        role="region"
        aria-label={ariaLabel}
        inert={!open}
        className={cn(
          "flex items-center gap-2 rounded-xl bg-ink py-1.5 pr-1.5 pl-4 text-paper shadow-[0_10px_30px_rgba(20,18,10,0.28)]",
          "transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
          open ? "pointer-events-auto opacity-100" : "translate-y-4 opacity-0"
        )}
      >
        <span className="flex items-center gap-2 pr-1 text-[13px] whitespace-nowrap">
          {dot ? (
            <span
              aria-hidden
              className={cn(
                "size-2 shrink-0 rounded-full",
                dot === "signal" ? "bg-signal" : "bg-brand"
              )}
            />
          ) : null}
          {label}
        </span>

        {extra}

        {actions.length ? (
          <span aria-hidden className="mx-0.5 h-4 w-px bg-paper/20" />
        ) : null}

        {actions.map((action) => (
          <button
            key={action.id}
            type={action.type ?? "button"}
            form={action.form}
            onClick={action.onClick}
            disabled={action.disabled || action.pending}
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[7px] px-3 text-[13px] font-medium whitespace-nowrap transition-[color,background-color,opacity] disabled:opacity-50",
              VARIANT[action.variant ?? "default"]
            )}
          >
            {action.icon ? <HugeiconsIcon icon={action.icon} size={14} strokeWidth={1.8} /> : null}
            {action.label}
            {action.pending ? <Spinner /> : null}
          </button>
        ))}

        {onDismiss ? (
          <button
            type="button"
            onClick={onDismiss}
            aria-label={dismissLabel}
            className="grid size-8 shrink-0 place-items-center rounded-[7px] text-paper/70 transition-colors hover:bg-paper/10 hover:text-paper"
          >
            <HugeiconsIcon icon={Cancel01Icon} size={14} />
          </button>
        ) : null}
      </div>
    </div>,
    document.body
  )
}

/** "Tout sélectionner (396)" — the inline link a bulk bar offers. */
export function FloatingBarLink({
  onClick,
  children,
}: {
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-[12.5px] whitespace-nowrap text-paper/70 underline-offset-2 transition-colors hover:text-paper hover:underline"
    >
      {children}
    </button>
  )
}
