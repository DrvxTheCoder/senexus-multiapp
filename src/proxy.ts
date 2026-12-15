import NextAuth from "next-auth"
import { NextResponse } from "next/server"

import { edgeAuthConfig } from "@/server/auth/config.edge"

/**
 * Next 16 renames middleware to proxy. This file must stay edge-safe: it reads
 * the session cookie and nothing else. No Prisma, no bcrypt, no database.
 *
 * The check here is deliberately optimistic — it redirects anonymous traffic
 * away from application routes so we do not render a shell for someone who
 * cannot see it. Real authorisation is `requireFirmAccess`, on the server, per
 * request. This is not a security boundary.
 */
const { auth } = NextAuth(edgeAuthConfig)

const PUBLIC_PREFIXES = [
  "/auth",
  "/api/auth",
  // The manifest and its icons must be reachable without a session, or the
  // browser cannot offer installation on the sign-in page — which is precisely
  // the inconsistency the previous application had. They contain no data.
  "/manifest.webmanifest",
  "/icons/",
  // Card verification. A pharmacist at a counter has no account, so this one
  // page is public by design (plan §6). Its only credential is the HMAC-signed
  // token in the URL, which the page itself verifies — being listed here
  // exempts it from the session redirect, not from that check.
  "/v/",
  // The participant portal's API. Its callers are participants, who have no
  // back-office session: each handler verifies the HMAC-signed bearer token
  // and loads the account itself (`requirePortalAccount`). Being listed here
  // exempts it from the session redirect, not from that check.
  "/api/portail/",
  // The scheduled jobs. Their caller is the host's scheduler, which has no
  // session: each handler checks `Authorization: Bearer $CRON_SECRET` itself
  // (`refuseCronCall`) and answers 503 when no secret is configured. Being
  // listed here exempts them from the session redirect, not from that check.
  "/api/cron/",
]

export default auth((req) => {
  const { pathname, search } = req.nextUrl

  if (PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return NextResponse.next()
  }

  if (!req.auth?.user) {
    const signIn = new URL("/auth/sign-in", req.nextUrl.origin)
    signIn.searchParams.set("callbackUrl", `${pathname}${search}`)
    return NextResponse.redirect(signIn)
  }

  return NextResponse.next()
})

export const config = {
  matcher: [
    /**
     * Everything except static assets and image optimisation. Route handlers
     * are included on purpose: an unauthenticated API call should not reach a
     * handler at all.
     */
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?)$).*)",
  ],
}
