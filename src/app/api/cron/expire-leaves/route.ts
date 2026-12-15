import { db } from "@/lib/db"
import { refuseCronCall } from "@/server/cron/authorize"
import { expireOverdueLeaveRequests } from "@/server/leaves/expiry"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST /api/cron/expire-leaves — refuses every leave request still pending
 * past its decision deadline (see `@/server/leaves/expiry`), in every firm.
 * `Authorization: Bearer $CRON_SECRET`; unset, the route answers 503.
 *
 * Meant to run with `expire-vouchers` from the host's scheduler; daily is
 * enough, the rule being by the day. Nothing depends on its timing: the HR
 * screens apply the same rule to their firm before they read, and approval
 * refuses an overdue request either way. What it adds is that a firm nobody
 * opens is kept current too.
 */
export async function POST(request: Request) {
  const refusal = refuseCronCall(request)
  if (refusal) return refusal

  return Response.json(await expireOverdueLeaveRequests(db))
}
