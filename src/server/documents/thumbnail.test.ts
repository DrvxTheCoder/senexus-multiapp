import { deflateSync } from "node:zlib"
import sharp from "sharp"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// The lookup is the route's job; nothing here may touch a database.
vi.mock("@/lib/db", () => ({ db: {} }))

import {
  THUMBNAIL_HEIGHT,
  THUMBNAIL_WIDTH,
  documentThumbnail,
} from "@/server/documents/thumbnail"
import type { StoredDocument } from "@/server/documents/stored-file"

const STORAGE = "https://storage.test"

let fetchMock: ReturnType<typeof vi.fn>
let sequence = 0

/** A fresh id per test: the cache lives for the whole process. */
const nextId = () => `doc-${(sequence += 1)}-${Date.now()}`

function stored(fileName: string, mimeType: string | null): StoredDocument {
  return {
    fileName,
    mimeType,
    fileSize: null,
    fileUrl: `${STORAGE}/u/${fileName}`,
    storageKey: `firm/employees/X/${fileName}`,
  }
}

function serve(bytes: Buffer, status = 200) {
  fetchMock.mockImplementation(async () => new Response(new Uint8Array(bytes), { status }))
}

/** A copier-style PDF: one A4 page, one Flate-wrapped JPEG covering it. */
function scannedPdf(jpeg: Buffer, width: number, height: number): Buffer {
  const stream = deflateSync(jpeg)
  return Buffer.concat([
    Buffer.from(
      "%PDF-1.4\n" +
        "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n" +
        "2 0 obj << /Type /Pages /Count 1 /Kids [3 0 R] >> endobj\n" +
        "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595.2 841.68] /Resources << /XObject << /Im0 4 0 R >> >> >> endobj\n" +
        `4 0 obj << /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter [/FlateDecode /DCTDecode] /Length ${stream.length} >>\nstream\n`,
      "latin1"
    ),
    stream,
    Buffer.from("\nendstream\nendobj\ntrailer << /Root 1 0 R >>\n%%EOF\n", "latin1"),
  ])
}

beforeEach(() => {
  vi.stubEnv("ZIPLINE_URL", STORAGE)
  fetchMock = vi.fn()
  vi.stubGlobal("fetch", fetchMock)
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function expectTileSizedWebp(bytes: Buffer) {
  const meta = await sharp(bytes).metadata()
  expect(meta.format).toBe("webp")
  expect(meta.width).toBe(THUMBNAIL_WIDTH)
  expect(meta.height).toBe(THUMBNAIL_HEIGHT)
}

describe("documentThumbnail", () => {
  it("shrinks an image to a tile-sized WebP", async () => {
    const png = await sharp({
      create: { width: 1800, height: 2400, channels: 4, background: { r: 200, g: 40, b: 40, alpha: 0.5 } },
    })
      .png()
      .toBuffer()
    serve(png)

    const result = await documentThumbnail(nextId(), stored("cni.png", "image/png"))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    await expectTileSizedWebp(result.bytes)
    expect(result.bytes.length).toBeLessThan(png.length)
  })

  it("draws page 1 of a scanned PDF", async () => {
    const jpeg = await sharp({
      create: { width: 1240, height: 1753, channels: 3, background: "#3366aa" },
    })
      .jpeg()
      .toBuffer()
    serve(scannedPdf(jpeg, 1240, 1753))

    const result = await documentThumbnail(nextId(), stored("passeport.pdf", "application/pdf"))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    await expectTileSizedWebp(result.bytes)

    // The scan's colour survives: this is the page, not a placeholder.
    const { data } = await sharp(result.bytes).raw().toBuffer({ resolveWithObject: true })
    expect(Math.abs(data[0]! - 0x33)).toBeLessThan(12)
    expect(Math.abs(data[2]! - 0xaa)).toBeLessThan(12)
  })

  it("has no thumbnail for a PDF that is not a scan, and remembers that", async () => {
    serve(Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n"))
    const id = nextId()

    expect(await documentThumbnail(id, stored("contrat.pdf", "application/pdf"))).toEqual({
      ok: false,
      status: 404,
    })
    await documentThumbnail(id, stored("contrat.pdf", "application/pdf"))
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("never fetches a type it cannot draw", async () => {
    const result = await documentThumbnail(
      nextId(),
      stored(
        "fiche.docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      )
    )
    expect(result).toEqual({ ok: false, status: 404 })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("answers 502 when storage fails, and never fetches a foreign host", async () => {
    serve(Buffer.alloc(0), 500)
    expect(await documentThumbnail(nextId(), stored("cv.pdf", "application/pdf"))).toEqual({
      ok: false,
      status: 502,
    })

    fetchMock.mockClear()
    const foreign = { ...stored("cv.pdf", "application/pdf"), fileUrl: "https://evil.test/x.pdf" }
    expect(await documentThumbnail(nextId(), foreign)).toEqual({ ok: false, status: 502 })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("draws a new thumbnail once the file is replaced", async () => {
    const red = await sharp({
      create: { width: 900, height: 1200, channels: 3, background: "#cc0000" },
    })
      .jpeg()
      .toBuffer()
    const blue = await sharp({
      create: { width: 900, height: 1200, channels: 3, background: "#0000cc" },
    })
      .jpeg()
      .toBuffer()
    const id = nextId()

    serve(red)
    const before = await documentThumbnail(id, stored("cni.jpg", "image/jpeg"))

    // Same row, new upload: a new storage address.
    serve(blue)
    const after = await documentThumbnail(id, stored("cni-2026.jpg", "image/jpeg"))

    expect(fetchMock).toHaveBeenCalledTimes(2)
    if (!before.ok || !after.ok) throw new Error("expected two thumbnails")
    const pixel = async (bytes: Buffer) =>
      (await sharp(bytes).raw().toBuffer({ resolveWithObject: true })).data
    expect((await pixel(before.bytes))[0]).toBeGreaterThan(180)
    expect((await pixel(after.bytes))[2]).toBeGreaterThan(180)
  })

  it("makes one thumbnail for concurrent requests, then serves it from memory", async () => {
    const jpeg = await sharp({
      create: { width: 900, height: 1200, channels: 3, background: "#888888" },
    })
      .jpeg()
      .toBuffer()
    serve(jpeg)
    const id = nextId()
    const document = stored("scan.jpg", "image/jpeg")

    const [a, b] = await Promise.all([
      documentThumbnail(id, document),
      documentThumbnail(id, document),
    ])
    const c = await documentThumbnail(id, document)

    expect(a.ok && b.ok && c.ok).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
