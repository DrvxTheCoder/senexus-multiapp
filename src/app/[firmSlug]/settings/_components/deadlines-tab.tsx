"use client"

import * as React from "react"

import { useAction } from "@/components/forms/use-action"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { ALERT_THRESHOLDS } from "@/lib/forms/settings-schemas"
import { cn } from "@/lib/utils"
import { harmoniseAlertThreshold } from "@/server/actions/firm-settings"

/**
 * Two different things, kept apart: the default a *new* contract starts from
 * (staged, saved with the bar), and a one-off action that rewrites the
 * threshold of *existing* active contracts to the saved default.
 */
export function DeadlinesTab({
  firmSlug,
  distribution,
  value,
  saved,
  onChange,
}: {
  firmSlug: string
  /** Active contracts per stored threshold, ascending. */
  distribution: { days: number; count: number }[]
  /** Default with any staged change applied. */
  value: number
  /** Default as stored. */
  saved: number
  onChange: (days: number) => void
}) {
  const [confirming, setConfirming] = React.useState(false)
  const harmonise = useAction(harmoniseAlertThreshold, {
    success: (data) =>
      data.count === 0
        ? "Aucun contrat à modifier."
        : `${data.count} contrat${data.count > 1 ? "s" : ""} passé${data.count > 1 ? "s" : ""} à ${data.days} jours.`,
    onSuccess: () => setConfirming(false),
  })

  const total = distribution.reduce((sum, row) => sum + row.count, 0)
  const atDefault = distribution.find((row) => row.days === saved)?.count ?? 0
  const outliers = total - atDefault
  const dirty = value !== saved

  // The saved value is always offered, even if it is not one of the presets.
  const options = [...new Set<number>([...ALERT_THRESHOLDS, saved])]
    .sort((a, b) => a - b)
    .map((days) => ({ value: String(days), label: `${days} jours` }))

  let hint: string
  if (dirty) {
    hint = "Enregistrez d'abord le nouveau seuil par défaut pour pouvoir l'appliquer aux contrats existants."
  } else if (outliers > 0) {
    hint = `${outliers} contrat${outliers > 1 ? "s" : ""} actif${outliers > 1 ? "s" : ""} ${outliers > 1 ? "utilisent" : "utilise"} un autre seuil que le seuil par défaut (${saved} jours).`
  } else {
    hint = "Aucun contrat à harmoniser."
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Alertes d&apos;échéance des contrats</CardTitle>
        <CardDescription>
          Nombre de jours avant la fin d&apos;un contrat où l&apos;alerte se déclenche.
        </CardDescription>
      </CardHeader>

      <CardContent className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-0.5">
            <h3 className="text-sm font-semibold" id="default-threshold-label">
              Seuil par défaut
            </h3>
            <p className="text-xs text-muted-foreground">
              Proposé à la création d&apos;un contrat. Chaque contrat conserve
              ensuite son propre seuil.
            </p>
          </div>
          <Select
            value={String(value)}
            onValueChange={(next) => next && onChange(Number(next))}
            items={options}
          >
            <SelectTrigger className="w-44" aria-labelledby="default-threshold-label">
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                {options.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <Separator />

        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-0.5">
            <h3 className="text-sm font-semibold">Répartition actuelle</h3>
            <p className="text-xs text-muted-foreground">
              {total > 0
                ? `${total} contrat${total > 1 ? "s" : ""} actif${total > 1 ? "s" : ""} · le seuil par défaut est surligné.`
                : "Aucun contrat actif pour le moment."}
            </p>
          </div>
          {total > 0 ? (
            <ul className="flex flex-col gap-3">
              {distribution.map((row) => {
                const isDefault = row.days === saved
                return (
                  <li
                    key={row.days}
                    className="grid grid-cols-[72px_1fr_110px] items-center gap-3 text-sm"
                  >
                    <span className={cn(isDefault && "font-medium")}>{row.days} jours</span>
                    <span
                      role="img"
                      aria-label={`${row.count} contrats à ${row.days} jours`}
                      className="h-2 overflow-hidden rounded-full bg-muted"
                    >
                      <span
                        className={cn(
                          "block h-full rounded-full",
                          isDefault ? "bg-primary" : "bg-muted-foreground/40"
                        )}
                        style={{ width: `${Math.max((row.count / total) * 100, 2)}%` }}
                      />
                    </span>
                    <span className="text-right text-muted-foreground tabular-nums">
                      {row.count} contrat{row.count > 1 ? "s" : ""}
                    </span>
                  </li>
                )
              })}
            </ul>
          ) : null}
        </div>

        <Separator />

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <h3 className="text-sm font-semibold">Harmoniser les contrats existants</h3>
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {hint}
            </p>
          </div>
          <Button
            variant="outline"
            disabled={dirty || outliers === 0 || harmonise.pending}
            onClick={() => setConfirming(true)}
          >
            {outliers > 0 && !dirty
              ? `Appliquer ${saved} jours aux ${outliers} contrat${outliers > 1 ? "s" : ""}`
              : `Tous les contrats sont à ${saved} jours`}
          </Button>
        </div>
      </CardContent>

      <CardFooter className="border-t text-xs text-muted-foreground">
        Le seuil est stocké par contrat. Les contrats terminés gardent le leur.
      </CardFooter>

      <AlertDialog
        open={confirming}
        onOpenChange={(open) => !harmonise.pending && setConfirming(open)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Appliquer {saved} jours à {outliers} contrat{outliers > 1 ? "s" : ""} ?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Le seuil d&apos;alerte de ces contrats actifs sera remplacé. Cette
              action ne peut pas être annulée automatiquement.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={harmonise.pending}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              disabled={harmonise.pending}
              onClick={() => harmonise.run({ firmSlug })}
            >
              {harmonise.pending ? "Application…" : "Appliquer"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}
