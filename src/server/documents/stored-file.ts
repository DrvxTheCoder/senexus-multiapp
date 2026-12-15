import "server-only"

import { db } from "@/lib/db"
import type { FirmContext } from "@/server/auth/require-firm-access"

/**
 * §3.7 — reading an employee document's bytes, for the two routes that serve
 * them: the file itself and its thumbnail. Both go through here so they cannot
 * drift apart on who may read what, or on which hosts are ever fetched.
 */

export type StoredDocument = {
  fileName: string
  fileUrl: string | null
  storageKey: string
  mimeType: string | null
  fileSize: number | null
}

/**
 * The document, if the caller may read it.
 *
 * Scoped to the caller's firm *and* to their client portfolio, so a
 * responsable cannot pull a file belonging to an employee outside it. A
 * document from another tenant resolves to `null` exactly like one that does
 * not exist: the answer must not confirm that the id is real.
 */
export function findReadableDocument(
  ctx: FirmContext,
  documentId: string
): Promise<StoredDocument | null> {
  return db.employeeDocument.findFirst({
    where: {
      id: documentId,
      firmId: ctx.firmId,
      ...(ctx.assignedClientIds
        ? { employee: { assignedClientId: { in: ctx.assignedClientIds } } }
        : {}),
    },
    select: {
      fileName: true,
      fileUrl: true,
      storageKey: true,
      mimeType: true,
      fileSize: true,
    },
  })
}

/**
 * The legacy data holds either an absolute Zipline URL or a storage key. Only
 * http(s) is ever fetched, and only from the configured host when one is set,
 * so a hostile value in the column cannot turn these routes into a proxy for
 * arbitrary URLs.
 */
export function resolveSource(fileUrl: string | null, storageKey: string): string | null {
  const base = process.env.ZIPLINE_URL?.replace(/\/$/, "")

  if (fileUrl) {
    let parsed: URL
    try {
      parsed = new URL(fileUrl)
    } catch {
      return null
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null
    if (base) {
      const allowed = new URL(base)
      if (parsed.host !== allowed.host) return null
    }
    return parsed.toString()
  }

  if (!base || !storageKey) return null
  return `${base}/${storageKey.replace(/^\//, "")}`
}

/** Fetches from storage, server-side. The token never reaches the browser. */
export function fetchStoredFile(
  source: string,
  init: { signal?: AbortSignal } = {}
): Promise<Response> {
  return fetch(source, {
    headers: process.env.ZIPLINE_TOKEN
      ? { Authorization: process.env.ZIPLINE_TOKEN }
      : undefined,
    cache: "no-store",
    signal: init.signal,
  })
}
