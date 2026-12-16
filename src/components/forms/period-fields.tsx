"use client"

import * as React from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Calendar03Icon } from "@hugeicons/core-free-icons"

import { DateField, FieldGrid, SelectField } from "@/components/forms/controls"
import { DatePicker } from "@/components/forms/date-picker"
import {
  DURATION_PRESETS,
  allowsOpenEnd,
  resolveEnd,
  spanDays,
  type DurationChoice,
} from "@/lib/contract-period"
import { formatDateProse, formatNumber } from "@/lib/format"
import { cn } from "@/lib/utils"

/**
 * Start, duration, and the end date that follows — instead of a second
 * calendar and mental date arithmetic.
 *
 * The user picks "6 mois"; the end date is computed and *shown* ("Fin le
 * 15 juin 2027 · 182 jours"). A date picker appears only for "Personnalisée".
 * A month is calendar months minus a day, both bounds inclusive, which is how
 * the server counts a contract's days (see `lib/contract-period`).
 */

/** An ISO date in prose, read at local noon so no timezone moves the day. */
export const proseDate = (iso: string) => formatDateProse(`${iso}T12:00:00`)

export function PeriodFields({
  idPrefix,
  type,
  startLabel = "Début",
  start,
  onStartChange,
  startError,
  choice,
  onChoiceChange,
  customEnd,
  onCustomEndChange,
  endError,
  annotate,
  allowOpenEnd = false,
  durationRequired,
}: {
  idPrefix: string
  /** The contract type: CDI has no end; prestation may have none. */
  type: string
  startLabel?: string
  start: string
  onStartChange: (value: string) => void
  startError?: string
  choice: DurationChoice
  onChoiceChange: (value: DurationChoice) => void
  customEnd: string
  onCustomEndChange: (value: string) => void
  /** Shown under the computed end: required, order, ceiling. */
  endError?: string
  /** A note on a preset, e.g. "dépasse le plafond de 1 j". */
  annotate?: (months: number) => string | null
  /** Offer "Indéterminée" whatever the type: an older contract that has none. */
  allowOpenEnd?: boolean
  durationRequired?: boolean
}) {
  const isCdi = type === "CDI"
  const openAllowed = allowOpenEnd || allowsOpenEnd(type)

  const options = isCdi
    ? [{ value: "indef", label: "Indéterminée" }]
    : [
        ...DURATION_PRESETS.map((months) => {
          const note = annotate?.(months)
          return {
            value: String(months),
            label: `${months} mois${note ? ` — ${note}` : ""}`,
          }
        }),
        { value: "custom", label: "Personnalisée…" },
        ...(openAllowed ? [{ value: "indef", label: "Indéterminée" }] : []),
      ]

  const end = resolveEnd(start, isCdi ? "indef" : choice, customEnd)
  const days = end ? spanDays(start, end) : 0
  const effective: DurationChoice = isCdi ? "indef" : choice

  return (
    <div className="space-y-2">
      <FieldGrid>
        <DateField
          id={`${idPrefix}-start`}
          label={startLabel}
          required
          value={start}
          onChange={onStartChange}
          error={startError}
        />
        <SelectField
          id={`${idPrefix}-duration`}
          label="Durée"
          required={durationRequired && !isCdi}
          value={effective}
          onChange={(next) => onChoiceChange(next as DurationChoice)}
          options={options}
          placeholder={isCdi ? undefined : "Choisir une durée…"}
          disabled={isCdi}
          hint={isCdi ? "Un CDI n'a pas de date de fin." : undefined}
        />
      </FieldGrid>

      <div
        className={cn(
          "flex min-h-10 flex-wrap items-center gap-x-2 gap-y-1 rounded-[7px] border px-3 py-1.5 text-[13px]",
          endError
            ? "border-alert bg-alert-tint/40 text-ink-2"
            : effective === "" || (effective === "custom" && !days)
              ? "border-dashed border-line-2 bg-sub text-ink-3"
              : "border-line bg-surface text-ink-2"
        )}
      >
        <HugeiconsIcon
          icon={Calendar03Icon}
          size={15}
          className="shrink-0 text-ink-3"
        />
        {effective === "indef" ? (
          <span>
            <span className="font-medium text-ink">Durée indéterminée</span> —
            pas de date de fin.
          </span>
        ) : effective === "custom" ? (
          <>
            <label htmlFor={`${idPrefix}-end`}>Fin le</label>
            <div className="w-44">
              <DatePicker
                id={`${idPrefix}-end`}
                value={customEnd}
                onChange={onCustomEndChange}
                invalid={Boolean(endError)}
                describedBy={endError ? `${idPrefix}-end-error` : undefined}
              />
            </div>
            {days ? (
              <span>
                ·{" "}
                <span className="num font-medium text-ink">
                  {formatNumber(days)} jours
                </span>
              </span>
            ) : null}
          </>
        ) : effective !== "" && end ? (
          <span>
            Fin le{" "}
            <span className="font-medium text-ink">{proseDate(end)}</span> ·{" "}
            <span className="num">{formatNumber(days)} jours</span>
          </span>
        ) : (
          <span>
            {start
              ? "Choisissez une durée : la date de fin est calculée pour vous."
              : "Indiquez la date de début."}
          </span>
        )}
      </div>
      {endError ? (
        <p
          id={`${idPrefix}-end-error`}
          role="alert"
          className="text-[11.5px] text-alert"
        >
          {endError}
        </p>
      ) : null}
    </div>
  )
}
