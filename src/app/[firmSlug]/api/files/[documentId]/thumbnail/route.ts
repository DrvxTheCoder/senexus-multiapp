import { requireFirmAccess } from "@/server/auth/require-firm-access"
import { findReadableDocument } from "@/server/documents/stored-file"
import { documentThumbnail } from "@/server/documents/thumbnail"
import { statusForError } from "@/server/errors"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * §3.7 — a document's thumbnail, behind the same access check as the file.
 *
 * Membership, tenant and client scope are checked on every request, *before*
 * the in-process cache is consulted, so the cache can never answer a caller
 * the file route would refuse. See `server/documents/thumbnail.ts` for what is
 * rendered and why the response itself is never stored by the browser.
 *
 * 404 covers both "no such document for you" and "this document has no
 * thumbnail"; a tile treats them the same way, by showing its placeholder.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ firmSlug: string; documentId: string }> }
) {
  const { firmSlug, documentId } = await params

  try {
    const ctx = await requireFirmAccess(firmSlug)

    const document = await findReadableDocument(ctx, documentId)
    if (!document) return new Response(null, { status: 404 })

    const thumbnail = await documentThumbnail(documentId, document)
    if (!thumbnail.ok) return new Response(null, { status: thumbnail.status })

    return new Response(new Uint8Array(thumbnail.bytes), {
      headers: {
        "Content-Type": "image/webp",
        "Content-Length": String(thumbnail.bytes.length),
        // Personnel documents: no shared cache, no stored copy.
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    })
  } catch (error) {
    const status = statusForError(error)
    if (status === 500) throw error
    return new Response(null, { status })
  }
}
