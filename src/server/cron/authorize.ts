import "server-only"

import { timingSafeEqual } from "node:crypto"

/**
 * The guard every `/api/cron/*` route runs first: `Authorization: Bearer
 * $CRON_SECRET`, compared in constant time.
 *
 * Returns the response to send when the call is refused, or `null` to go on.
 * Unset or too short, the secret makes the route answer 503 rather than run
 * open.
 */
export function refuseCronCall(request: Request): Response | null {
  const secret = process.env.CRON_SECRET
  if (!secret || secret.length < 16) {
    return Response.json({ error: "NOT_CONFIGURED" }, { status: 503 })
  }
  const given = Buffer.from(
    /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1] ?? ""
  )
  const expected = Buffer.from(secret)
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return Response.json({ error: "UNAUTHENTICATED" }, { status: 401 })
  }
  return null
}
