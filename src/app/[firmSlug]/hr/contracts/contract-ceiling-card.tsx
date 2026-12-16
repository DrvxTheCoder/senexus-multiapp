"use client"

import * as React from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Alert02Icon, CheckmarkCircle02Icon } from "@hugeicons/core-free-icons"

import { proseDate } from "@/components/forms/period-fields"
import { Avatar } from "@/components/primitives"
import { Spinner } from "@/components/spinner"
import {
  addDaysIso,
  ceilingProjection,
  latestEndWithin,
  limitReachedOn,
  signedUntil,
  type CeilingPreview,
} from "@/lib/contract-period"
import { initialsOf } from "@/lib/employee-picker"
import { formatNumber } from "@/lib/format"
import {
  INTERIM_CEILING_DAYS,
  INTERIM_WARNING_DAYS,
} from "@/lib/interim-ceiling-rule"
import { cn } from "@/lib/utils"

/**
 * The interim ceiling, live, while an interim contract is being written.
 *
 * The refusal used to arrive after submit, as a sentence. Here the employee's
 * position is on screen as soon as they are chosen, and the contract being
 * written is drawn on the same bar — so a duration that crosses the line is
 * visible before anyone presses "Créer", with a one-click way back under it.
 *
 * Two figures, because the server tests the second: days **worked** to date,
 * and days **signed** — worked plus the rest of the contracts already running.
 * An employee at 611 worked days whose current contract runs another six
 * months is already past the ceiling, and the card says so in those terms
 * rather than showing 611 and refusing.
 *
 * The figures are the server's own (`previewInterimCeiling` runs the
 * computation `createContract` runs), and a contract is counted by the days it
 * *adds* to the signed ones, overlaps once, as the server counts it — so what
 * this card accepts the server accepts.
 */
export function ContractCeilingCard({
  employee,
  preview,
  loading,
  start,
  added,
  contractDays,
  onFix,
  onStartAt,
}: {
  employee: { name: string; matricule: string }
  preview: CeilingPreview | null
  loading: boolean
  /** Start of the contract being written. */
  start: string
  /** Days it adds to the signed contracts; 0 while its end is unknown. */
  added: number
  /** Its own length, overlaps included. */
  contractDays: number
  /** Sets a custom end date that keeps the contract within the ceiling. */
  onFix: (end: string) => void
  /** Moves the start, to follow the contract already running. */
  onStartAt: (start: string) => void
}) {
  if (loading || !preview) {
    return (
      <Shell bad={false} employee={employee}>
        {loading ? (
          <div className="flex items-center gap-2 text-[12.5px] text-ink-3">
            <Spinner /> Calcul du cumul…
          </div>
        ) : (
          <p className="text-[12.5px] text-ink-3">
            Cumul indisponible : le plafond sera vérifié à
            l&apos;enregistrement.
          </p>
        )}
      </Shell>
    )
  }

  const limit = INTERIM_CEILING_DAYS
  const projection = ceilingProjection(preview, added, limit)
  const ahead = Math.max(0, preview.projectedDays - preview.usedDays)
  const signedEnd = signedUntil(preview.periods)
  const reachedOn = limitReachedOn(preview.periods, limit)
  const workedOut = preview.usedDays >= limit
  const signedOver = !workedOut && preview.projectedDays > limit
  const signedAtLimit = !workedOut && preview.projectedDays === limit
  const blocked = workedOut || signedOver || signedAtLimit
  const maxEnd = start ? latestEndWithin(preview, start, limit) : ""
  // A start inside a contract still running: almost always meant to follow it.
  const followsOn =
    !blocked && ahead > 0 && start && signedEnd && start <= signedEnd
      ? addDaysIso(signedEnd, 1)
      : ""
  const shared = Math.max(0, contractDays - added)

  return (
    <Shell
      bad={blocked || projection.over > 0}
      employee={employee}
      figures={
        <dl className="grid grid-cols-[auto_auto] items-baseline gap-x-2 gap-y-0.5 text-right text-[12px] leading-tight">
          <dt className="text-ink-3">Effectués</dt>
          <dd className="num font-medium text-ink">
            {formatNumber(preview.usedDays)} j
          </dd>
          {ahead > 0 ? (
            <>
              <dt className="text-ink-3">Contrats signés</dt>
              <dd
                className={cn(
                  "num font-medium",
                  preview.projectedDays > limit ? "text-alert" : "text-ink"
                )}
              >
                {formatNumber(preview.projectedDays)} j
              </dd>
            </>
          ) : null}
        </dl>
      }
    >
      <Gauge preview={preview} added={added} over={projection.over > 0} />

      {workedOut ? (
        <Message
          tone="alert"
          detail="Aucun nouvel intérim n'est possible : la relation est requalifiable en CDI."
        >
          Plafond atteint : {formatNumber(preview.usedDays)} j d&apos;intérim
          effectués.
        </Message>
      ) : signedOver ? (
        <Message
          tone="alert"
          detail={
            <>
              Le contrat en cours court jusqu&apos;au{" "}
              <b className="font-medium text-ink">{proseDate(signedEnd)}</b>,
              soit {formatNumber(preview.projectedDays)} j au total ; le {limit}
              <sup>e</sup> jour tombe le{" "}
              <b className="font-medium text-ink">{proseDate(reachedOn)}</b>.
              Aucun intérim ne peut s&apos;y ajouter : écourtez ce contrat au{" "}
              {proseDate(reachedOn)} au plus tard, ou requalifiez en CDI.
            </>
          }
        >
          Les contrats signés dépassent déjà le plafond de{" "}
          {formatNumber(preview.projectedDays - limit)} j.
        </Message>
      ) : signedAtLimit ? (
        <Message
          tone="alert"
          detail="Aucun jour d'intérim ne reste après leur terme : au-delà, requalification en CDI."
        >
          Les contrats signés atteignent le plafond le {proseDate(reachedOn)}.
        </Message>
      ) : projection.over > 0 ? (
        <Message
          tone="alert"
          detail={
            maxEnd
              ? null
              : `Plus aucun jour disponible à partir du ${proseDate(start)}.`
          }
        >
          Ce contrat dépasse le plafond de {formatNumber(projection.over)} j.
          {maxEnd ? (
            <button
              type="button"
              onClick={() => onFix(maxEnd)}
              className="inline-flex h-7 items-center rounded-[7px] border border-line-2 bg-surface px-2 text-[12px] font-medium text-ink hover:bg-sub"
            >
              Fin au plus tard le {proseDate(maxEnd)}
            </button>
          ) : null}
        </Message>
      ) : added > 0 || contractDays > 0 ? (
        <Message
          tone="ok"
          detail={
            shared > 0
              ? `${formatNumber(shared)} j de ce contrat chevauchent un contrat déjà signé : ils ne comptent qu'une fois.`
              : null
          }
        >
          Cumul après ce contrat :{" "}
          <span className="num font-medium">
            {formatNumber(projection.projected)} j
          </span>{" "}
          sur {limit} · il restera {formatNumber(limit - projection.projected)}{" "}
          j.
        </Message>
      ) : (
        <p className="text-[12.5px] text-ink-3">
          Il reste{" "}
          <span className="num font-medium text-ink">
            {formatNumber(projection.remaining)} j
          </span>{" "}
          avant le plafond
          {ahead > 0
            ? `, contrats signés jusqu'au ${proseDate(signedEnd)} compris`
            : ""}
          .
        </p>
      )}

      {followsOn ? (
        <p className="flex flex-wrap items-center gap-1.5 border-t border-dashed border-line pt-2 text-[12.5px] text-ink-3">
          Ce contrat commence pendant celui en cours, qui court jusqu&apos;au{" "}
          {proseDate(signedEnd)}.
          <button
            type="button"
            onClick={() => onStartAt(followsOn)}
            className="inline-flex h-7 items-center rounded-[7px] border border-line-2 bg-surface px-2 text-[12px] font-medium text-ink hover:bg-sub"
          >
            Commencer le {proseDate(followsOn)}
          </button>
          <span className="basis-full text-[11.5px]">
            Pour prolonger ce contrat, « Renouveler » sur sa ligne garde la
            chaîne de renouvellement.
          </span>
        </p>
      ) : null}
    </Shell>
  )
}

function Shell({
  bad,
  employee,
  figures,
  children,
}: {
  bad: boolean
  employee: { name: string; matricule: string }
  figures?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div
      className={cn(
        "space-y-2.5 rounded-[9px] border px-3 py-2.5",
        bad ? "border-alert/40 bg-alert-tint/30" : "border-line bg-sub"
      )}
    >
      <div className="flex items-center gap-2.5">
        <Avatar initials={initialsOf(employee.name)} size={30} />
        <div className="min-w-0">
          <div className="truncate text-[13px] font-medium text-ink">
            {employee.name}
          </div>
          <div className="mono text-[11.5px] text-ink-3">
            {employee.matricule}
          </div>
        </div>
        <div className="ml-auto">{figures}</div>
      </div>
      {children}
    </div>
  )
}

function Message({
  tone,
  detail,
  children,
}: {
  tone: "ok" | "alert"
  /** A second, quieter line: the reason in figures, or the way out. */
  detail?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div className="space-y-1">
      <p
        className={cn(
          "flex flex-wrap items-center gap-1.5 text-[12.5px]",
          tone === "ok" ? "text-ok" : "font-medium text-alert"
        )}
      >
        <HugeiconsIcon
          icon={tone === "ok" ? CheckmarkCircle02Icon : Alert02Icon}
          size={14}
          className="shrink-0"
        />
        {children}
      </p>
      {detail ? (
        <p className="pl-5 text-[12px] leading-snug text-ink-3">{detail}</p>
      ) : null}
    </div>
  )
}

/**
 * Worked days solid, days signed but not yet worked lighter, the days this
 * contract adds hatched — red when they cross. Ticks at the warning band and
 * the ceiling, and a legend, because three greys on one bar explain nothing.
 */
function Gauge({
  preview,
  added,
  over,
}: {
  preview: CeilingPreview
  added: number
  over: boolean
}) {
  const total = preview.projectedDays + added
  const scale = Math.max(800, total + 20)
  const pct = (days: number) =>
    `${Math.min(100, (days / scale) * 100).toFixed(2)}%`
  const ahead = Math.max(0, preview.projectedDays - preview.usedDays)

  return (
    <div>
      <div
        role="img"
        aria-label={`${preview.usedDays} jours effectués${ahead ? `, ${preview.projectedDays} avec les contrats signés` : ""}${added ? `, ${total} avec ce contrat` : ""}, plafond ${INTERIM_CEILING_DAYS}.`}
        className="relative h-2 rounded-full bg-sunken"
      >
        <div
          className="absolute inset-y-0 left-0 rounded-l-full bg-ink-3"
          style={{ width: pct(preview.usedDays) }}
        />
        {ahead ? (
          <div
            className="absolute inset-y-0 bg-ink-3/40"
            style={{ left: pct(preview.usedDays), width: pct(ahead) }}
          />
        ) : null}
        {added ? (
          <div
            className={cn(
              "absolute inset-y-0 rounded-r-full",
              over ? "bg-alert" : "bg-brand"
            )}
            style={{
              left: pct(preview.projectedDays),
              width: pct(added),
              backgroundImage:
                "repeating-linear-gradient(135deg, transparent 0 4px, rgb(255 255 255 / 0.28) 4px 8px)",
            }}
          />
        ) : null}
        <span
          aria-hidden
          className="absolute -top-1 -bottom-1 w-0.5 rounded bg-signal"
          style={{ left: pct(INTERIM_WARNING_DAYS) }}
        />
        <span
          aria-hidden
          className="absolute -top-1 -bottom-1 w-0.5 rounded bg-alert"
          style={{ left: pct(INTERIM_CEILING_DAYS) }}
        />
      </div>
      <div
        aria-hidden
        className="mono relative mt-1 h-3.5 text-[10.5px] text-ink-3"
      >
        <span
          className="absolute -translate-x-1/2"
          style={{ left: pct(INTERIM_WARNING_DAYS) }}
        >
          {INTERIM_WARNING_DAYS}
        </span>
        <span
          className="absolute -translate-x-1/2"
          style={{ left: pct(INTERIM_CEILING_DAYS) }}
        >
          {INTERIM_CEILING_DAYS}
        </span>
      </div>
      <div
        aria-hidden
        className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-ink-3"
      >
        <Swatch className="bg-ink-3">Effectués</Swatch>
        {ahead ? (
          <Swatch className="bg-ink-3/40">Signés, à venir</Swatch>
        ) : null}
        {added ? (
          <Swatch className={over ? "bg-alert" : "bg-brand"}>Ce contrat</Swatch>
        ) : null}
      </div>
    </div>
  )
}

function Swatch({
  className,
  children,
}: {
  className: string
  children: React.ReactNode
}) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className={cn("size-2 rounded-[2px]", className)} />
      {children}
    </span>
  )
}
