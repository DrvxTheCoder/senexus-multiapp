"use client"

import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  ContactBookIcon,
  CubeIcon,
  Files02Icon,
  HealthIcon,
  IdIcon,
  InformationCircleIcon,
} from "@hugeicons/core-free-icons"

import { TagCode } from "@/components/primitives"
import { Card, CardContent } from "@/components/ui/card"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Switch } from "@/components/ui/switch"
import { notify } from "@/lib/toast"
import { cn } from "@/lib/utils"

import type { ModuleRow } from "./types"

/**
 * Categorical identity per module — never a state. Each tint carries its
 * dark pair. Unknown modules fall back to a neutral cube.
 */
const MODULE_LOOK: Record<string, { icon: IconSvgElement; tint: string; short?: string }> = {
  crm: {
    icon: ContactBookIcon,
    tint: "bg-blue-50 text-blue-700 ring-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:ring-blue-900",
  },
  documents: {
    icon: Files02Icon,
    tint: "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:ring-amber-900",
  },
  ipm: {
    icon: HealthIcon,
    tint: "bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:ring-rose-900",
  },
  hr: {
    icon: IdIcon,
    tint: "bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-900",
    short: "RH",
  },
}

const FALLBACK_LOOK = {
  icon: CubeIcon,
  tint: "bg-zinc-100 text-zinc-700 ring-zinc-200 dark:bg-zinc-900 dark:text-zinc-300 dark:ring-zinc-800",
}

/**
 * Module switches are staged: nothing reaches the server until the save bar.
 * Dependencies are enforced on both sides here and again by the action —
 * Documents cannot be switched on without HR, and switching HR off takes
 * Documents with it, saying so.
 */
export function ModulesTab({
  modules,
  current,
  memberCount,
  onChange,
}: {
  modules: ModuleRow[]
  /** Enabled state with staged changes applied, by module id. */
  current: Record<string, boolean>
  memberCount: number
  onChange: (next: Record<string, boolean>) => void
}) {
  const byId = new Map(modules.map((row) => [row.id, row]))
  const nameOf = (id: string) => {
    const row = byId.get(id)
    return row ? (MODULE_LOOK[row.slug]?.short ?? row.name) : "un module"
  }

  function toggle(row: ModuleRow, on: boolean) {
    const next = { ...current, [row.id]: on }
    if (!on) {
      // Everything that (transitively) needs this module goes off with it.
      const dropped: string[] = []
      let changed = true
      while (changed) {
        changed = false
        for (const other of modules) {
          if (next[other.id] && other.requires.some((dep) => !next[dep])) {
            next[other.id] = false
            dropped.push(other.name)
            changed = true
          }
        }
      }
      if (dropped.length > 0) {
        notify.warning(
          `${dropped.join(", ")} ${dropped.length > 1 ? "sont aussi désactivés" : "est aussi désactivé"} : ${dropped.length > 1 ? "ils dépendent" : "il dépend"} de ${row.name}.`
        )
      }
    }
    onChange(next)
  }

  const active = modules.filter((row) => current[row.id]).length

  return (
    <section className="flex flex-col gap-4" aria-labelledby="modules-title">
      <div className="flex flex-col gap-0.5">
        <h2 id="modules-title" className="text-base font-semibold tracking-tight">
          Modules
        </h2>
        <p className="text-sm text-muted-foreground">
          Un module désactivé disparaît de la navigation de tous les membres.
        </p>
      </div>

      <ul className="grid max-w-[560px] grid-cols-1 gap-4 min-[420px]:grid-cols-2 lg:max-w-none lg:grid-cols-4">
        {modules.map((row) => {
          const look = MODULE_LOOK[row.slug] ?? FALLBACK_LOOK
          const on = current[row.id] ?? false
          const changed = on !== row.enabled
          const missing = row.requires.filter((dep) => !current[dep])
          const blocked = !on && missing.length > 0

          let status: { label: string; tone: "ok" | "warn" | "muted"; title: string }
          if (blocked) {
            status = {
              label: `Nécessite ${missing.map(nameOf).join(", ")}`,
              tone: "warn",
              title: `Activez d'abord ${missing.map((id) => byId.get(id)?.name ?? id).join(", ")} pour activer ce module.`,
            }
          } else if (changed) {
            const label = on ? "Sera visible" : "Sera masqué"
            status = {
              label,
              tone: on ? "ok" : "warn",
              title: `${label} pour ${memberCount} membre${memberCount > 1 ? "s" : ""} à l'enregistrement.`,
            }
          } else {
            status = on
              ? { label: "Actif", tone: "ok", title: "Actif" }
              : { label: "Désactivé", tone: "muted", title: "Désactivé" }
          }

          return (
            <li key={row.id}>
              <Card
                className={cn(
                  "aspect-square transition-colors",
                  !on && "bg-muted/50",
                  changed && "ring-2 ring-primary"
                )}
              >
                <CardContent className="flex h-full flex-col items-center">
                  <div className="flex w-full items-center justify-between gap-2">
                    <span
                      title={status.title}
                      className={cn(
                        "inline-flex min-w-0 items-center gap-1.5 text-xs font-medium",
                        status.tone === "ok" && "text-ok",
                        status.tone === "warn" && "text-warning-foreground",
                        status.tone === "muted" && "text-muted-foreground"
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "size-1.5 shrink-0 rounded-full",
                          status.tone === "ok" && "bg-ok",
                          status.tone === "warn" && "bg-warning",
                          status.tone === "muted" && "bg-muted-foreground/50"
                        )}
                      />
                      <span className="truncate">{status.label}</span>
                    </span>
                    <Switch
                      checked={on}
                      disabled={blocked}
                      onCheckedChange={(next) => toggle(row, next)}
                      aria-label={`Activer ${row.name}`}
                      title={blocked ? status.title : undefined}
                    />
                  </div>

                  <span
                    aria-hidden
                    className={cn(
                      "my-auto grid size-20 place-items-center rounded-full ring-1 transition-colors sm:size-24",
                      on ? look.tint : "bg-muted text-muted-foreground ring-border"
                    )}
                  >
                    <HugeiconsIcon icon={look.icon} className="size-9 sm:size-11" strokeWidth={1.5} />
                  </span>

                  <div className="flex items-center justify-center gap-1">
                    <h3
                      className={cn(
                        "text-center text-sm font-semibold tracking-tight",
                        !on && "text-muted-foreground"
                      )}
                    >
                      {row.name}
                    </h3>
                    <Popover>
                      <PopoverTrigger
                        openOnHover
                        delay={150}
                        aria-label={`À propos de ${row.name}`}
                        className="grid size-6 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground data-popup-open:bg-muted data-popup-open:text-foreground"
                      >
                        <HugeiconsIcon icon={InformationCircleIcon} className="size-4" />
                      </PopoverTrigger>
                      <PopoverContent side="top">
                        <PopoverTitle className="flex items-center gap-2">
                          {row.name}
                          <TagCode>{row.basePath}</TagCode>
                        </PopoverTitle>
                        {row.description ? (
                          <PopoverDescription>{row.description}</PopoverDescription>
                        ) : null}
                        {row.requires.length > 0 ? (
                          <p className="border-t pt-2 text-xs text-muted-foreground">
                            Nécessite : {row.requires.map((id) => byId.get(id)?.name ?? id).join(", ")}
                          </p>
                        ) : null}
                      </PopoverContent>
                    </Popover>
                  </div>
                </CardContent>
              </Card>
            </li>
          )
        })}
      </ul>

      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
        <span className="tabular-nums">
          {active} module{active > 1 ? "s" : ""} actif{active > 1 ? "s" : ""} sur {modules.length}
        </span>
        <span>Les changements s&apos;appliquent à l&apos;enregistrement.</span>
      </div>
    </section>
  )
}
