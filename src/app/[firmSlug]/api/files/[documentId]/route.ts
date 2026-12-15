import { requireFirmAccess } from "@/server/auth/require-firm-access"
import {
  fetchStoredFile,
  findReadableDocument,
  resolveSource,
} from "@/server/documents/stored-file"
import { statusForError } from "@/server/errors"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * §3.7 — authenticated file access.
 *
 * Uploaded files live on a Zipline instance whose URLs are public and
 * unguessable-but-not-secret. The stored URL stays in the database exactly as
 * it is; what changes is that nothing ever renders it. Bytes are fetched
 * server-side and streamed back through this route, which:
 *
 *   1. requires a session and a membership of this firm;
 *   2. verifies the document belongs to *this* firm before reading anything;
 *   3. re-applies the caller's client scope, so a responsable cannot pull a
 *      file belonging to an employee outside their portfolio;
 *   4. sets Content-Disposition and a private cache header.
 *
 * A document id from another tenant is a 404, not a 403: the answer must not
 * confirm that the id exists. Steps 2 and 3 live in `stored-file.ts`, shared
 * with the thumbnail route next to this one.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ firmSlug: string; documentId: string }> }
) {
  const { firmSlug, documentId } = await params

  // `?download=1` is what makes the Télécharger button save rather than
  // navigate. Everything else keeps `inline`, so the preview dialog and a new
  // tab both render the file instead of prompting.
  const asAttachment =
    new URL(request.url).searchParams.get("download") === "1"

  try {
    const ctx = await requireFirmAccess(firmSlug)

    const document = await findReadableDocument(ctx, documentId)

    if (!document) {
      return new Response(null, { status: 404 })
    }

    // Found and authorised, but the stored location is unusable — a wrong host,
    // a malformed URL, or no storage key at all. That is a data problem, not an
    // access problem, so it answers 502 and is logged. A caller who may *not*
    // see the document still got the 404 above, so the distinction leaks
    // nothing.
    const source = resolveSource(document.fileUrl, document.storageKey)
    if (!source) {
      console.warn(
        `Document ${documentId} has no resolvable storage location ` +
          `(fileUrl host not allowed, or storageKey empty).`
      )
      return new Response(null, { status: 502 })
    }

    const upstream = await fetchStoredFile(source)

    if (!upstream.ok || !upstream.body) {
      return new Response(null, { status: 502 })
    }

    const headers = new Headers({
      "Content-Type":
        document.mimeType ?? upstream.headers.get("content-type") ?? "application/octet-stream",
      // `inline` so a PDF opens in the viewer; the filename is still honoured
      // when the user saves it.
      "Content-Disposition": `${asAttachment ? "attachment" : "inline"}; filename="${encodeURIComponent(document.fileName)}"`,
      // Personnel documents must not be cached by an intermediary.
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    })

    const length = upstream.headers.get("content-length")
    if (length) headers.set("Content-Length", length)

    return new Response(upstream.body, { status: 200, headers })
  } catch (error) {
    const status = statusForError(error)
    if (status === 500) throw error
    return new Response(null, { status })
  }
}
