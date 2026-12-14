"use server"

import {
  DECISION_ACTIONS,
  restoreDecisionsSchema,
  settleDecisionsSchema,
} from "@/lib/forms/decision-schemas"
import { firmAction } from "@/server/actions/define-action"

/**
 * Taking items out of the Décisions queue, and putting them back.
 *
 * Nothing about the employee, contract or document changes: these record that
 * someone looked at the situation and decided. Each key gets its own audit row
 * — that row *is* the state `listDecisions` reads — so "who postponed this, and
 * when" has an answer.
 *
 * Undo writes a restore rather than deleting the row: the audit log is
 * append-only, and the latest entry per key is what counts.
 */

export const settleDecisions = firmAction({
  input: settleDecisionsSchema,
  minimumRole: "MANAGER",
  revalidate: (input) => `/${input.firmSlug}/decisions`,
  handler: async ({ input, audit }) => {
    const keys = [...new Set(input.keys)]
    const until = input.snoozeDays
      ? new Date(Date.now() + input.snoozeDays * 86_400_000).toISOString()
      : null

    for (const key of keys) {
      await audit({
        action: until ? DECISION_ACTIONS.snooze : DECISION_ACTIONS.done,
        entity: "DECISION",
        entityId: key,
        metadata: until ? { until } : undefined,
      })
    }

    return { keys, snoozeDays: input.snoozeDays ?? null }
  },
})

export const restoreDecisions = firmAction({
  input: restoreDecisionsSchema,
  minimumRole: "MANAGER",
  revalidate: (input) => `/${input.firmSlug}/decisions`,
  handler: async ({ input, audit }) => {
    const keys = [...new Set(input.keys)]
    for (const key of keys) {
      await audit({
        action: DECISION_ACTIONS.restore,
        entity: "DECISION",
        entityId: key,
      })
    }
    return { count: keys.length }
  },
})
