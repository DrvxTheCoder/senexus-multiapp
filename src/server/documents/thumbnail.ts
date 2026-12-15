import "server-only"

import sharp from "sharp"

import { documentKind } from "@/lib/document-kind"
import { pageOneScan } from "@/server/documents/pdf-page-scan"
import {
  fetchStoredFile,
  resolveSource,
  type StoredDocument,
} from "@/server/documents/stored-file"

/**
 * Document thumbnails for the tiles on an employee's Documents tab.
 *
 * A tile used to load the whole file to draw a card a few hundred pixels
 * wide: up to 2 MB per image, a fresh Zipline round trip each time (the file
 * route is `no-store`), and nothing at all for a PDF. This produces a WebP of
 * about 20–40 KB, already cropped to the tile's shape:
 *
 *   image  the file, resized (EXIF orientation applied, as browsers do)
 *   pdf    page 1's scan, when page 1 is one (see `pdf-page-scan.ts`)
 *   other  none
 *
 * ## Caching
 *
 * The response stays `private, no-store` like every other route serving
 * personnel files, so no copy lands in a browser cache. The speed comes from a
 * cache **in this process** instead, keyed by the document *and* where its
 * file is stored: a replaced file is a new upload at a new address, so it
 * gets a new thumbnail without anything having to invalidate the old one,
 * which simply ages out. A thumbnail is computed once and served from memory
 * after that, to any caller who passes the route's access check first. The
 * cache is bounded by bytes, and a failure is remembered only briefly so a
 * storage outage heals on its own.
 *
 * Work is deduplicated per document and at most `MAX_CONCURRENT` thumbnails
 * are made at once, so a page of twenty tiles cannot pile twenty 2 MB
 * downloads and decodes onto the server together. Decoding and encoding run in
 * sharp's own thread pool, off the event loop.
 */

export const THUMBNAIL_WIDTH = 640
export const THUMBNAIL_HEIGHT = 400

export type ThumbnailResult =
  | { ok: true; bytes: Buffer }
  /** 404: no thumbnail can exist. 502: storage did not answer. */
  | { ok: false; status: 404 | 502 }

/** Bump when the output changes, so a running dev server drops stale entries. */
const VERSION = 1
const CACHE_BUDGET_BYTES = 32 * 1024 * 1024
const FAILURE_TTL_MS = 10 * 60 * 1000
const MAX_CONCURRENT = 3
const FETCH_TIMEOUT_MS = 15_000
/** Uploads are capped at 2 MB; legacy files can be larger, but not this large. */
const MAX_SOURCE_BYTES = 20 * 1024 * 1024
const MAX_INPUT_PIXELS = 50_000_000

type Slot = { result: ThumbnailResult; size: number; expires: number }

type State = {
  slots: Map<string, Slot>
  bytes: number
  inflight: Map<string, Promise<ThumbnailResult>>
  running: number
  waiting: (() => void)[]
}

// On globalThis so hot reloads in development share one cache and one queue.
const globalForThumbnails = globalThis as unknown as {
  documentThumbnails: State | undefined
}
const state: State = (globalForThumbnails.documentThumbnails ??= {
  slots: new Map(),
  bytes: 0,
  inflight: new Map(),
  running: 0,
  waiting: [],
})

/**
 * The thumbnail for a document the caller has **already** been authorised to
 * read. The cache is keyed by document id alone, so the access check must
 * come first, every time, in the route.
 */
export function documentThumbnail(
  documentId: string,
  document: StoredDocument
): Promise<ThumbnailResult> {
  // The storage address is part of the key: replacing the file changes it.
  const key = `${VERSION}:${documentId}:${document.fileUrl ?? document.storageKey}`

  const cached = read(key)
  if (cached) return Promise.resolve(cached)

  const pending = state.inflight.get(key)
  if (pending) return pending

  const job = withSlot(() => generate(document))
    .catch((): ThumbnailResult => ({ ok: false, status: 404 }))
    .then((result) => {
      write(key, result)
      return result
    })
    .finally(() => state.inflight.delete(key))

  state.inflight.set(key, job)
  return job
}

async function generate(document: StoredDocument): Promise<ThumbnailResult> {
  const kind = documentKind(document)
  if (kind === "other") return { ok: false, status: 404 }

  const source = resolveSource(document.fileUrl, document.storageKey)
  // The file route logs this case when someone opens the file; a tile grid
  // would only repeat it once per document.
  if (!source) return { ok: false, status: 502 }

  const bytes = await download(source)
  if (bytes === "unavailable") return { ok: false, status: 502 }
  if (bytes === "too-large") return { ok: false, status: 404 }

  let image: sharp.Sharp
  if (kind === "image") {
    // Browsers honour EXIF orientation for <img>, so the thumbnail must too.
    image = sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "none" }).rotate()
  } else {
    const scan = await pageOneScan(bytes)
    if (!scan) return { ok: false, status: 404 }
    image =
      scan.kind === "jpeg"
        ? sharp(scan.bytes, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "none" })
        : sharp(scan.pixels, {
            raw: { width: scan.width, height: scan.height, channels: scan.channels },
          })
    // Explicit angle only: a PDF viewer ignores a JPEG's own EXIF orientation.
    if (scan.rotate) image = image.rotate(scan.rotate)
  }

  const thumbnail = await image
    .resize(THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT, { fit: "cover", position: "top" })
    .flatten({ background: "#ffffff" })
    .webp({ quality: 72 })
    .toBuffer()

  return { ok: true, bytes: thumbnail }
}

async function download(source: string): Promise<Buffer | "unavailable" | "too-large"> {
  try {
    const upstream = await fetchStoredFile(source, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
    if (!upstream.ok) {
      await upstream.body?.cancel()
      console.warn("Thumbnail source unavailable", { status: upstream.status })
      return "unavailable"
    }
    if (Number(upstream.headers.get("content-length")) > MAX_SOURCE_BYTES) {
      await upstream.body?.cancel()
      return "too-large"
    }
    const bytes = Buffer.from(await upstream.arrayBuffer())
    return bytes.length > MAX_SOURCE_BYTES ? "too-large" : bytes
  } catch (error) {
    console.warn("Thumbnail source unreachable", {
      reason: error instanceof Error ? error.name : "unknown",
    })
    return "unavailable"
  }
}

/* -------------------------------------------------------------------------- */

/** At most `MAX_CONCURRENT` at once; a finished job hands its slot straight on. */
async function withSlot<T>(task: () => Promise<T>): Promise<T> {
  if (state.running < MAX_CONCURRENT) state.running += 1
  else await new Promise<void>((resolve) => state.waiting.push(resolve))

  try {
    return await task()
  } finally {
    const next = state.waiting.shift()
    if (next) next()
    else state.running -= 1
  }
}

function read(key: string): ThumbnailResult | undefined {
  const slot = state.slots.get(key)
  if (!slot) return undefined
  if (slot.expires < Date.now()) {
    drop(key, slot)
    return undefined
  }
  // Re-inserting moves the entry to the end: Map order is the LRU order.
  state.slots.delete(key)
  state.slots.set(key, slot)
  return slot.result
}

function write(key: string, result: ThumbnailResult): void {
  const size = result.ok ? result.bytes.length : 64
  if (size > CACHE_BUDGET_BYTES / 16) return

  const existing = state.slots.get(key)
  if (existing) drop(key, existing)

  state.slots.set(key, {
    result,
    size,
    expires: result.ok ? Number.POSITIVE_INFINITY : Date.now() + FAILURE_TTL_MS,
  })
  state.bytes += size

  for (const [oldestKey, oldest] of state.slots) {
    if (state.bytes <= CACHE_BUDGET_BYTES) break
    drop(oldestKey, oldest)
  }
}

function drop(key: string, slot: Slot): void {
  state.slots.delete(key)
  state.bytes -= slot.size
}
