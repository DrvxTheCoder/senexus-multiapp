/**
 * What a stored document can be previewed as.
 *
 * Decided from the stored MIME type, with the extension as a fallback because
 * legacy rows were written with `mimeType` null. Shared by the preview dialog,
 * the document tiles and the thumbnail route, so the three can never disagree
 * about which files have a picture.
 */
export type DocumentKind = "image" | "pdf" | "other"

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif"])

export function documentKind(document: {
  fileName: string
  mimeType?: string | null
}): DocumentKind {
  const mime = document.mimeType?.toLowerCase() ?? ""
  if (mime.startsWith("image/")) return "image"
  if (mime === "application/pdf") return "pdf"

  const extension = document.fileName.toLowerCase().split(".").pop() ?? ""
  if (IMAGE_EXTENSIONS.has(extension)) return "image"
  if (extension === "pdf") return "pdf"
  return "other"
}
