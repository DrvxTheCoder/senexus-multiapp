import "server-only"

import type { Prisma } from "@prisma/client"

import type { db } from "@/lib/db"

/**
 * A leave request nobody decided in time is refused, not left pending.
 *
 * The deadline is the end of the later of two days: the first day of leave,
 * and the day the request was made. The first covers the ordinary case — once
 * the leave has begun, approving it after the fact means nothing. The second
 * keeps a back-dated request (sick leave recorded on return, say) from being
 * refused the moment it is created: it can still be decided that day.
 *
 * Days are UTC days, which are Dakar's, and dates are stored at noon UTC, so
 * a leave starting "today" stays decidable until midnight.
 *
 * Applied by `expireOverdueLeaveRequests`: from `/api/cron/expire-leaves`, and
 * before each screen that lists pending requests, so what they show is never
 * a request that can no longer be decided. `approveLeave` refuses one by the
 * same rule, for a page opened before the deadline and acted on after it.
 *
 * No audit row: there is no actor to write one for. The request itself says
 * what happened — `reviewedBy` empty and the reason below.
 */

export const AUTO_REJECTION_REASON =
  "Refusée automatiquement : la demande n'a pas été validée à temps."

type Client = Prisma.TransactionClient | typeof db

function startOfUtcDay(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()))
}

/** The last day a request can be decided: the later of its start and its request. */
export function leaveDecisionDeadline(request: {
  startDate: Date
  requestedAt: Date
}): Date {
  return startOfUtcDay(
    request.startDate > request.requestedAt ? request.startDate : request.requestedAt
  )
}

export function isLeaveOverdue(
  request: { startDate: Date; requestedAt: Date },
  now: Date = new Date()
): boolean {
  return leaveDecisionDeadline(request) < startOfUtcDay(now)
}

/** Refuses every pending request past its deadline. Idempotent. */
export async function expireOverdueLeaveRequests(
  client: Client,
  input: { now?: Date; firmId?: string } = {}
): Promise<{ rejected: number }> {
  const now = input.now ?? new Date()
  const today = startOfUtcDay(now)

  // "The later of the two days is before today" is "both are", which keeps
  // the comparison to plain column-against-value filters.
  const { count } = await client.leaveRequest.updateMany({
    where: {
      status: "PENDING",
      startDate: { lt: today },
      requestedAt: { lt: today },
      ...(input.firmId ? { firmId: input.firmId } : {}),
    },
    data: {
      status: "REJECTED",
      reviewedAt: now,
      reviewedBy: null,
      rejectionReason: AUTO_REJECTION_REASON,
    },
  })
  return { rejected: count }
}
