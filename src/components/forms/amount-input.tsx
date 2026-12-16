"use client"

import * as React from "react"

import { fieldProps, inputClass } from "@/components/forms/form-field"
import { formatNumber } from "@/lib/format"
import { cn } from "@/lib/utils"

/** Digits of a formatted amount: "350 000" → "350000". */
export const digitsOf = (value: string) => value.replace(/\D/g, "")

/**
 * An amount as the field shows it, with thousands separators. The schemas'
 * `amountField` strips the spaces again, so the formatted string is what is
 * submitted.
 */
export function formatAmount(value: string | number): string {
  const digits = digitsOf(String(value))
  return digits ? formatNumber(Number(digits)) : ""
}

/**
 * A text input with a fixed unit on its right edge — "FCFA", "h / sem". With
 * `amount`, what is typed is reformatted as it is typed: whole francs only,
 * grouped by thousands, so 1500000 cannot be misread as 150000.
 */
export function SuffixInput({
  id,
  value,
  onChange,
  onBlur,
  inputRef,
  error,
  suffix,
  amount = false,
  placeholder,
  type = "text",
  min,
  max,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  onBlur?: () => void
  inputRef?: React.Ref<HTMLInputElement>
  error?: string
  suffix: string
  amount?: boolean
  placeholder?: string
  type?: "text" | "number"
  min?: number
  max?: number
}) {
  return (
    <div className="relative">
      <input
        {...fieldProps(id, error)}
        ref={inputRef}
        type={type}
        min={min}
        max={max}
        value={value ?? ""}
        onChange={(event) =>
          onChange(
            amount ? formatAmount(event.target.value) : event.target.value
          )
        }
        onBlur={onBlur}
        inputMode={amount ? "numeric" : undefined}
        autoComplete="off"
        placeholder={placeholder}
        className={cn(inputClass, "num", suffix.length > 4 ? "pr-16" : "pr-14")}
      />
      <span className="mono pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-[11.5px] text-ink-3">
        {suffix}
      </span>
    </div>
  )
}
