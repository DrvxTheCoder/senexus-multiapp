import { z } from "zod"

/** The four tabs of the Décisions page, in display order. */
export const DECISION_GROUPS = ["plafond", "contrat", "dossier", "document"] as const
export type DecisionGroup = (typeof DECISION_GROUPS)[number]

export function isDecisionGroup(value: unknown): value is DecisionGroup {
  return typeof value === "string" && (DECISION_GROUPS as readonly string[]).includes(value)
}

/** Audit actions that take an item out of the queue, or put it back. */
export const DECISION_ACTIONS = {
  done: "DECISION_DONE",
  snooze: "DECISION_SNOOZE",
  restore: "DECISION_RESTORE",
} as const

export const SNOOZE_DAYS = [7, 15, 30] as const

const keys = z
  .array(z.string().min(1).max(200))
  .min(1, "Sélectionnez au moins un élément.")
  .max(500)

export const settleDecisionsSchema = z.object({
  firmSlug: z.string().min(1),
  keys,
  /** Absent: handled. Present: out of the queue for that many days. */
  snoozeDays: z
    .number()
    .int()
    .refine((days) => (SNOOZE_DAYS as readonly number[]).includes(days))
    .optional(),
})

export const restoreDecisionsSchema = z.object({
  firmSlug: z.string().min(1),
  keys,
})
