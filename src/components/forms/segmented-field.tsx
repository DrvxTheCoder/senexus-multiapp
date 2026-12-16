"use client"

import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * A short, fixed list of choices shown all at once: one click instead of the
 * open-then-pick of a select. For five options or fewer — a contract type.
 *
 * Native radios underneath, so the arrow keys move between choices and Tab
 * leaves the group, as a radio group should, without re-implementing either.
 * The look is the toolbar `SegmentedControl`'s, at field height.
 */
export function SegmentedField<T extends string>({
  name,
  label,
  value,
  onChange,
  options,
  required,
  error,
  hint,
  className,
  inputRef,
}: {
  name: string
  label: string
  value: T | ""
  onChange: (value: T) => void
  options: readonly { value: T; label: string }[]
  required?: boolean
  error?: string
  hint?: string
  className?: string
  /** The first radio, for react-hook-form's focus-on-error. */
  inputRef?: React.Ref<HTMLInputElement>
}) {
  const labelId = `${name}-label`
  return (
    <div className={cn("space-y-1.5", className)}>
      <span id={labelId} className="block text-[12.5px] text-ink-2">
        {label}
        {required ? (
          <span aria-hidden className="ml-0.5 text-alert">
            *
          </span>
        ) : null}
      </span>
      <div
        role="radiogroup"
        aria-labelledby={labelId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${name}-error` : undefined}
        className={cn(
          "grid gap-0.5 rounded-[8px] border border-transparent bg-sunken p-0.5",
          error && "border-alert"
        )}
        style={{
          gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`,
        }}
      >
        {options.map((option, index) => (
          <label key={option.value} className="relative">
            <input
              ref={index === 0 ? inputRef : undefined}
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              className="peer absolute inset-0 m-0 cursor-pointer opacity-0"
            />
            <span
              className={cn(
                "block h-8 truncate rounded-[6px] px-1 text-center text-[13px] leading-8 text-ink-2 transition-colors",
                "peer-hover:bg-surface/60 peer-focus-visible:outline-2 peer-focus-visible:outline-brand",
                "peer-checked:bg-surface peer-checked:font-medium peer-checked:text-ink peer-checked:shadow-[0_1px_2px_rgba(19,30,28,0.07)]"
              )}
            >
              {option.label}
            </span>
          </label>
        ))}
      </div>
      {hint && !error ? (
        <p className="text-[11.5px] text-ink-3">{hint}</p>
      ) : null}
      {error ? (
        <p
          id={`${name}-error`}
          role="alert"
          className="text-[11.5px] text-alert"
        >
          {error}
        </p>
      ) : null}
    </div>
  )
}
