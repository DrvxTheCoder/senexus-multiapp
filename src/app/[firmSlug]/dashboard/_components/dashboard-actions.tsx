"use client"

import * as React from "react"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { HugeiconsIcon } from "@hugeicons/react"
import { Alert02Icon, ArrowDown01Icon, Download01Icon, PlusSignIcon } from "@hugeicons/core-free-icons"

import { SegmentedControl } from "@/components/primitives"
import { Badge } from "@/components/reui/badge"
import { buttonVariants } from "@/components/ui/button"
import { ButtonGroup } from "@/components/ui/button-group"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Kbd } from "@/components/ui/kbd"
import {
  DASHBOARD_PERIODS,
  PERIOD_SPECS,
  type DashboardPeriod,
} from "@/lib/dashboard-period"
import { formatNumber } from "@/lib/format"
import { HR_QUICK_ACTIONS, type HrQuickActionId } from "@/lib/hr-quick-actions"
import { cn } from "@/lib/utils"

/**
 * The dashboard header's controls: the period, the export and the write
 * actions, on one row.
 *
 * The secondary actions live in the primary button's menu rather than in a
 * row of tiles, each with its single-key shortcut and, where there is a queue
 * behind it, the size of that queue. The breaches also get a compact button of
 * their own when there are any, because that is the one count with a legal
 * deadline behind it. On a phone everything but the period and the primary
 * button folds into the menu.
 */

/** True when a keystroke belongs to a field, a menu or a dialog, not the page. */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true
  return Boolean(target.closest('[role="dialog"], [role="menu"], [role="listbox"]'))
}

/** One listener for every shortcut on the page; ignores typing and chords. */
function useShortcuts(map: Record<string, () => void>) {
  React.useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat) return
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (isTypingTarget(event.target)) return
      const run = map[event.key.toUpperCase()]
      if (!run) return
      event.preventDefault()
      run()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [map])
}

export function DashboardActions({
  firmSlug,
  period,
  canWrite,
  exportHref,
  counts,
}: {
  firmSlug: string
  period: DashboardPeriod
  canWrite: boolean
  exportHref: string
  counts: Partial<Record<HrQuickActionId, number>>
}) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [pending, startTransition] = React.useTransition()

  const hrefOf = React.useCallback((path: string) => `/${firmSlug}${path}`, [firmSlug])

  const shortcuts = React.useMemo(
    () =>
      canWrite
        ? Object.fromEntries(
            HR_QUICK_ACTIONS.map((action) => [action.shortcut, () => router.push(hrefOf(action.path))])
          )
        : {},
    [canWrite, router, hrefOf]
  )
  useShortcuts(shortcuts)

  function choosePeriod(next: DashboardPeriod) {
    const params = new URLSearchParams(searchParams.toString())
    if (next === "12m") params.delete("periode")
    else params.set("periode", next)
    const query = params.toString()
    startTransition(() => router.push(query ? `${pathname}?${query}` : pathname, { scroll: false }))
  }

  const [primary, ...secondary] = HR_QUICK_ACTIONS
  const breaches = counts.ceiling ?? 0

  return (
    <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
      <div className={cn("transition-opacity", pending && "opacity-60")} aria-busy={pending}>
        <SegmentedControl
          ariaLabel="Période"
          value={period}
          onChange={choosePeriod}
          options={DASHBOARD_PERIODS.map((value) => ({ value, label: PERIOD_SPECS[value].label }))}
        />
      </div>

      <a
        href={exportHref}
        data-no-progress
        className={cn(buttonVariants({ variant: "outline" }), "hidden sm:inline-flex")}
      >
        <HugeiconsIcon icon={Download01Icon} size={14} />
        Exporter
      </a>

      {canWrite && breaches > 0 ? (
        <Link
          href={hrefOf("/decisions?categorie=plafond")}
          className={cn(buttonVariants({ variant: "outline" }), "hidden xl:inline-flex")}
        >
          <HugeiconsIcon icon={Alert02Icon} size={14} className="text-alert" />
          Dépassements
          <Badge variant="destructive-light" size="sm" className="num">
            {formatNumber(breaches)}
          </Badge>
        </Link>
      ) : null}

      {canWrite ? (
        <ButtonGroup>
          <Link data-slot="button" href={hrefOf(primary.path)} className={buttonVariants()}>
            <HugeiconsIcon icon={PlusSignIcon} size={14} />
            {primary.label}
          </Link>
          <DropdownMenu>
            <DropdownMenuTrigger
              data-slot="button"
              aria-label="Autres actions"
              className={cn(
                buttonVariants({ size: "icon" }),
                "border-l border-l-[color-mix(in_oklch,var(--primary-foreground)_25%,transparent)]"
              )}
            >
              <HugeiconsIcon icon={ArrowDown01Icon} size={14} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72">
              <DropdownMenuGroup>
                <DropdownMenuLabel>Actions rapides</DropdownMenuLabel>
                {[primary, ...secondary].map((action) => {
                  const count = counts[action.id]
                  return (
                    <DropdownMenuItem
                      key={action.id}
                      onClick={() => router.push(hrefOf(action.path))}
                      className="gap-2.5 py-1.5"
                    >
                      <HugeiconsIcon icon={action.icon} size={15} className="text-ink-3" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{action.label}</span>
                        <span className="block truncate text-[11.5px] text-muted-foreground">
                          {action.hint}
                        </span>
                      </span>
                      {count ? (
                        <Badge
                          variant={action.id === "ceiling" ? "destructive-light" : "warning-light"}
                          size="sm"
                          className="num"
                        >
                          {formatNumber(count)}
                        </Badge>
                      ) : null}
                      <Kbd>{action.shortcut}</Kbd>
                    </DropdownMenuItem>
                  )
                })}
              </DropdownMenuGroup>
              <DropdownMenuSeparator className="sm:hidden" />
              <DropdownMenuItem
                className="gap-2.5 sm:hidden"
                onClick={() => {
                  window.location.href = exportHref
                }}
              >
                <HugeiconsIcon icon={Download01Icon} size={15} className="text-ink-3" />
                Exporter l'effectif
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </ButtonGroup>
      ) : null}
    </div>
  )
}
