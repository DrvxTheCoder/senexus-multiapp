import "server-only"

import { promisify } from "node:util"
import { constants, inflate } from "node:zlib"

/**
 * The picture on page 1 of a *scanned* PDF, without a PDF renderer.
 *
 * Nearly every document an HR team uploads (ID card, passport, diploma,
 * certificate, medical note) comes off a copier, and a copier's PDF is one
 * photograph per page with nothing else drawn on it. For those files the
 * embedded image *is* the page, and handing it to sharp gives a thumbnail
 * that is cheaper than rasterising and looks exactly like what a viewer shows.
 *
 * So this reads just enough PDF to find that image: page 1 through the page
 * tree (compressed object streams included, which PDF 1.5+ writers use), the
 * images on it, and their bytes. It deliberately does not try to be a
 * renderer:
 *
 * - **Only a page-sized image counts.** The largest image on page 1 is used
 *   only when its aspect ratio matches the page's. A generated contract with a
 *   logo in the corner, or a letter with a pasted photo, gets `null` (the
 *   placeholder) rather than a thumbnail of the logo masquerading as the page.
 * - **Only encodings sharp can finish.** JPEG (`DCTDecode`, bare or wrapped in
 *   `FlateDecode` as Canon copiers write it), and 8-bit grey/RGB/CMYK or 1-bit
 *   grey samples behind `FlateDecode`, PNG predictors included. CCITT, JBIG2
 *   and JPEG 2000 (black-and-white and some colour scanners) return `null`.
 * - **Encrypted files return `null`**: their streams are ciphertext.
 *
 * The input is untrusted, so every loop is bounded, decompression is capped
 * against zip bombs, and any parse failure is `null`, never an exception.
 * Decompression runs on the libuv thread pool; the only work on the event
 * loop is a linear scan of the file (2 MB at most, by the upload limit) and,
 * for the rare unencoded scan, undoing PNG row filters.
 */

export type Rotation = 0 | 90 | 180 | 270

export type PageScan =
  /** An encoded JPEG, ready for sharp as-is. */
  | { kind: "jpeg"; bytes: Buffer; rotate: Rotation }
  /** Unpacked 8-bit samples, for sharp's raw input. */
  | {
      kind: "raw"
      pixels: Buffer
      width: number
      height: number
      channels: 1 | 3
      rotate: Rotation
    }

/** Beyond this the scan is not decoded at all (~6300 × 6300). */
const MAX_PIXELS = 40_000_000
/** Hard cap on any single decompressed stream. */
const MAX_INFLATED_BYTES = 64 * 1024 * 1024
/** Below this on its longer side, an image is a logo or a stamp, not a page. */
const MIN_SCAN_SIDE = 300
/** How far the image's aspect ratio may stray from the page's. */
const ASPECT_TOLERANCE = 0.1

export async function pageOneScan(pdf: Buffer): Promise<PageScan | null> {
  try {
    if (!pdf.subarray(0, 1024).toString("latin1").includes("%PDF-")) return null
    const document = await readDocument(pdf)
    if (!document) return null
    return await scanOf(document)
  } catch {
    // Malformed, truncated, hostile: all of them are "no thumbnail".
    return null
  }
}

/* ==========================================================================
 * Values
 * ========================================================================== */

type Name = { readonly name: string }
type Ref = { readonly ref: number }
type Dict = Map<string, Value>
type StringValue = { readonly string: true }
type Value = number | boolean | null | Name | Ref | Dict | StringValue | Value[]

/** String contents are never needed here, only skipped. */
const STRING: StringValue = { string: true }

const isRef = (value: unknown): value is Ref =>
  typeof value === "object" && value !== null && "ref" in value
const isDict = (value: unknown): value is Dict => value instanceof Map
const nameOf = (value: Value | undefined): string | undefined =>
  typeof value === "object" && value !== null && "name" in value ? value.name : undefined
const numberOf = (value: Value | undefined): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined

class SyntaxFailure extends Error {}

/* ==========================================================================
 * Parsing
 * ========================================================================== */

const WHITESPACE = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20])
const DELIMITERS = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)))
const NUMERIC = /[0-9+\-.]/

/**
 * Just enough of the PDF object syntax (ISO 32000-1 §7.3) to read
 * dictionaries: numbers, names, references, arrays, dictionaries, and strings
 * skipped over. The text is the file read as latin1, so string offsets are
 * byte offsets.
 */
class Parser {
  constructor(
    private readonly text: string,
    public pos = 0
  ) {}

  skip(): void {
    const { text } = this
    while (this.pos < text.length) {
      const code = text.charCodeAt(this.pos)
      if (code === 0x25 /* % */) {
        while (this.pos < text.length && text[this.pos] !== "\n" && text[this.pos] !== "\r") {
          this.pos += 1
        }
      } else if (WHITESPACE.has(code)) {
        this.pos += 1
      } else {
        return
      }
    }
  }

  value(depth = 0): Value {
    if (depth > 32) throw new SyntaxFailure("nesting")
    this.skip()
    const { text } = this
    const char = text[this.pos]
    if (char === undefined) throw new SyntaxFailure("end of input")

    if (char === "<") {
      if (text[this.pos + 1] === "<") {
        this.pos += 2
        return this.dict(depth)
      }
      const end = text.indexOf(">", this.pos)
      if (end < 0) throw new SyntaxFailure("hex string")
      this.pos = end + 1
      return STRING
    }
    if (char === "[") {
      this.pos += 1
      const items: Value[] = []
      for (;;) {
        this.skip()
        if (text[this.pos] === "]") {
          this.pos += 1
          return items
        }
        if (this.pos >= text.length || items.length > 100_000) {
          throw new SyntaxFailure("array")
        }
        items.push(this.value(depth + 1))
      }
    }
    if (char === "(") {
      this.literal()
      return STRING
    }
    if (char === "/") {
      this.pos += 1
      return { name: this.word() }
    }
    if (NUMERIC.test(char)) return this.numberOrRef()

    const word = this.word()
    if (!word) throw new SyntaxFailure(`unexpected ${char}`)
    if (word === "true") return true
    if (word === "false") return false
    return null
  }

  private dict(depth: number): Dict {
    const dict: Dict = new Map()
    for (;;) {
      this.skip()
      if (this.text.startsWith(">>", this.pos)) {
        this.pos += 2
        return dict
      }
      if (this.text[this.pos] !== "/" || dict.size > 10_000) {
        throw new SyntaxFailure("dictionary")
      }
      this.pos += 1
      const key = this.word()
      dict.set(key, this.value(depth + 1))
    }
  }

  private word(): string {
    const { text } = this
    const start = this.pos
    while (this.pos < text.length) {
      const code = text.charCodeAt(this.pos)
      if (WHITESPACE.has(code) || DELIMITERS.has(code)) break
      this.pos += 1
    }
    return text.slice(start, this.pos)
  }

  private literal(): void {
    const { text } = this
    let depth = 0
    for (; this.pos < text.length; this.pos += 1) {
      const char = text[this.pos]
      if (char === "\\") {
        this.pos += 1
      } else if (char === "(") {
        depth += 1
      } else if (char === ")") {
        depth -= 1
        if (depth === 0) {
          this.pos += 1
          return
        }
      }
    }
    throw new SyntaxFailure("string")
  }

  number(): number {
    const { text } = this
    const start = this.pos
    while (this.pos < text.length && NUMERIC.test(text[this.pos]!)) this.pos += 1
    const parsed = Number(text.slice(start, this.pos))
    return Number.isFinite(parsed) ? parsed : 0
  }

  /** `12` alone, or `12 0 R` as a reference to object 12. */
  private numberOrRef(): number | Ref {
    const value = this.number()
    if (!Number.isInteger(value) || value < 0) return value

    const after = this.pos
    this.skip()
    if (/\d/.test(this.text[this.pos] ?? "")) {
      this.number()
      this.skip()
      const next = this.text.charCodeAt(this.pos + 1)
      if (
        this.text[this.pos] === "R" &&
        (Number.isNaN(next) || WHITESPACE.has(next) || DELIMITERS.has(next))
      ) {
        this.pos += 1
        return { ref: value }
      }
    }
    this.pos = after
    return value
  }
}

/* ==========================================================================
 * Objects
 * ========================================================================== */

type PdfObject = { value: Value; stream?: Buffer }

type PdfDocument = {
  objects: Map<number, PdfObject>
  resolve: (value: Value | undefined) => Value | undefined
}

/**
 * Every indirect object, found by scanning rather than through the xref.
 *
 * The cross-reference table is the part of a PDF most often broken by the
 * tools that write it, and a scan does not care. Stream data is stepped over,
 * never searched, so bytes inside an image cannot pass for an object header.
 * Later definitions win, which is what an incremental update means.
 */
async function readDocument(pdf: Buffer): Promise<PdfDocument | null> {
  const text = pdf.toString("latin1")
  // Encrypted streams are ciphertext; there is nothing to decode.
  if (/\/Encrypt\b/.test(text)) return null

  const objects = new Map<number, PdfObject>()
  const header = /(\d+)\s+\d+\s+obj\b/g
  let match: RegExpExecArray | null

  while ((match = header.exec(text))) {
    const parser = new Parser(text, header.lastIndex)
    let value: Value
    try {
      value = parser.value()
    } catch {
      continue
    }

    const object: PdfObject = { value }
    parser.skip()

    if (isDict(value) && text.startsWith("stream", parser.pos)) {
      let start = parser.pos + "stream".length
      if (text[start] === "\r") start += 1
      if (text[start] === "\n") start += 1

      const end = streamEnd(text, start, numberOf(value.get("Length")))
      if (end < 0) break
      object.stream = pdf.subarray(start, end)
      header.lastIndex = end
    } else {
      header.lastIndex = Math.max(header.lastIndex, parser.pos)
    }

    objects.set(Number(match[1]), object)
  }

  const resolve = (value: Value | undefined): Value | undefined => {
    let current = value
    for (let hops = 0; isRef(current); hops += 1) {
      if (hops > 16) return undefined
      current = objects.get(current.ref)?.value
    }
    return current
  }

  const document = { objects, resolve }
  await expandObjectStreams(document)
  return document
}

/** Where a stream's data ends: `/Length` when it checks out, else `endstream`. */
function streamEnd(text: string, start: number, declared: number | undefined): number {
  if (declared !== undefined && declared >= 0 && start + declared <= text.length) {
    const probe = new Parser(text, start + declared)
    probe.skip()
    if (text.startsWith("endstream", probe.pos)) return start + declared
  }

  // `/Length 12 0 R`, or a wrong length: fall back to the keyword, minus the
  // end-of-line that precedes it.
  let end = text.indexOf("endstream", start)
  if (end < 0) return -1
  if (text[end - 1] === "\n") end -= 1
  if (text[end - 1] === "\r") end -= 1
  return end
}

/**
 * PDF 1.5 packs small objects (the page tree among them) into compressed
 * object streams. Streams themselves are never inside one, so the images are
 * already indexed; this makes the dictionaries that lead to them reachable.
 */
async function expandObjectStreams(document: PdfDocument): Promise<void> {
  const containers = [...document.objects.values()].filter(
    (object) => isDict(object.value) && nameOf(object.value.get("Type")) === "ObjStm"
  )

  for (const container of containers.slice(0, 256)) {
    const dict = container.value as Dict
    const count = numberOf(document.resolve(dict.get("N")))
    const first = numberOf(document.resolve(dict.get("First")))
    if (!container.stream || !count || first === undefined) continue

    const decoded = await decodeFilters(container.stream, dict, document)
    if (!decoded || decoded.kind !== "bytes") continue

    const text = decoded.bytes.toString("latin1")
    const numbers = text.slice(0, first).match(/\d+/g) ?? []

    for (let i = 0; i + 1 < numbers.length && i / 2 < count; i += 2) {
      const objectNumber = Number(numbers[i])
      // A top-level definition is the newer one when both exist.
      if (document.objects.has(objectNumber)) continue
      try {
        const value = new Parser(text, first + Number(numbers[i + 1])).value()
        document.objects.set(objectNumber, { value })
      } catch {
        // One bad entry does not spoil its neighbours.
      }
    }
  }
}

/* ==========================================================================
 * Page 1
 * ========================================================================== */

type PageOne = {
  resources: Dict
  box: [number, number, number, number]
  rotate: Rotation
}

/** Follows the page tree to its first leaf, carrying inherited attributes. */
function pageOne(document: PdfDocument): PageOne | null {
  const { objects, resolve } = document

  let catalog: Dict | undefined
  for (const object of objects.values()) {
    if (isDict(object.value) && nameOf(object.value.get("Type")) === "Catalog") {
      catalog = object.value
    }
  }
  if (!catalog) return null

  let node = resolve(catalog.get("Pages"))
  let resources: Dict | undefined
  let box: Value | undefined
  let rotate: number | undefined

  for (let depth = 0; isDict(node) && depth < 32; depth += 1) {
    // Resources, MediaBox, CropBox and Rotate are inheritable (§7.7.3.4).
    const ownResources = resolve(node.get("Resources"))
    if (isDict(ownResources)) resources = ownResources
    box = resolve(node.get("CropBox")) ?? resolve(node.get("MediaBox")) ?? box
    rotate = numberOf(resolve(node.get("Rotate"))) ?? rotate

    const kids = resolve(node.get("Kids"))
    if (nameOf(node.get("Type")) === "Page" || !Array.isArray(kids)) {
      const rectangle = Array.isArray(box) ? box.map((v) => numberOf(resolve(v))) : []
      if (!resources || rectangle.length !== 4 || rectangle.some((v) => v === undefined)) {
        return null
      }
      return {
        resources,
        box: rectangle as [number, number, number, number],
        rotate: normaliseRotation(rotate ?? 0),
      }
    }
    node = resolve(kids[0])
  }
  return null
}

function normaliseRotation(degrees: number): Rotation {
  const turned = ((Math.round(degrees / 90) * 90) % 360 + 360) % 360
  return turned as Rotation
}

/** Image XObjects drawn on the page, looking one level into Form XObjects. */
function imagesOn(resources: Dict, document: PdfDocument, depth = 0): PdfObject[] {
  const xobjects = document.resolve(resources.get("XObject"))
  if (!isDict(xobjects) || depth > 2) return []

  const found: PdfObject[] = []
  for (const reference of [...xobjects.values()].slice(0, 500)) {
    if (!isRef(reference)) continue
    const object = document.objects.get(reference.ref)
    if (!object?.stream || !isDict(object.value)) continue

    const subtype = nameOf(object.value.get("Subtype"))
    if (subtype === "Image") {
      found.push(object)
    } else if (subtype === "Form") {
      const inner = document.resolve(object.value.get("Resources"))
      if (isDict(inner)) found.push(...imagesOn(inner, document, depth + 1))
    }
  }
  return found
}

async function scanOf(document: PdfDocument): Promise<PageScan | null> {
  const page = pageOne(document)
  if (!page) return null

  let best: { object: PdfObject; width: number; height: number } | null = null
  for (const object of imagesOn(page.resources, document)) {
    const dict = object.value as Dict
    if (document.resolve(dict.get("ImageMask")) === true) continue
    const width = numberOf(document.resolve(dict.get("Width")))
    const height = numberOf(document.resolve(dict.get("Height")))
    if (!width || !height || width < 1 || height < 1) continue
    if (!best || width * height > best.width * best.height) {
      best = { object, width, height }
    }
  }
  if (!best) return null

  const { width, height } = best
  if (Math.max(width, height) < MIN_SCAN_SIDE || width * height > MAX_PIXELS) return null

  // Only an image shaped like the page can be the page.
  const pageWidth = Math.abs(page.box[2] - page.box[0])
  const pageHeight = Math.abs(page.box[3] - page.box[1])
  if (!pageWidth || !pageHeight) return null
  const pageAspect = pageWidth / pageHeight
  if (Math.abs(width / height - pageAspect) / pageAspect > ASPECT_TOLERANCE) return null

  const decoded = await decodeFilters(best.object.stream!, best.object.value as Dict, document)
  if (!decoded) return null
  if (decoded.kind === "jpeg") {
    return { kind: "jpeg", bytes: decoded.bytes, rotate: page.rotate }
  }

  const samples = unpackSamples(decoded.bytes, best.object.value as Dict, width, height, document)
  return samples ? { ...samples, width, height, rotate: page.rotate } : null
}

/* ==========================================================================
 * Decoding
 * ========================================================================== */

const inflateAsync = promisify(inflate)

type Decoded = { kind: "jpeg"; bytes: Buffer } | { kind: "bytes"; bytes: Buffer }

/** Applies the stream's filter chain, as far as this module supports one. */
async function decodeFilters(
  data: Buffer,
  dict: Dict,
  document: PdfDocument
): Promise<Decoded | null> {
  const filterValue = document.resolve(dict.get("Filter"))
  const filters = (Array.isArray(filterValue) ? filterValue : filterValue ? [filterValue] : [])
    .map((filter) => nameOf(document.resolve(filter)))
  const parmsValue = document.resolve(dict.get("DecodeParms"))
  const parms = Array.isArray(parmsValue) ? parmsValue : [parmsValue]

  let bytes = data
  for (let i = 0; i < filters.length; i += 1) {
    const filter = filters[i]
    if (filter === "DCTDecode" || filter === "DCT") {
      // JPEG is the end of the line: sharp takes it from here.
      return i === filters.length - 1 ? { kind: "jpeg", bytes } : null
    }
    if (filter !== "FlateDecode" && filter !== "Fl") return null

    bytes = await inflateAsync(bytes, {
      maxOutputLength: MAX_INFLATED_BYTES,
      // Writers routinely truncate the final block; take what is there.
      finishFlush: constants.Z_SYNC_FLUSH,
    })

    const own = document.resolve(parms[i] ?? undefined)
    if (isDict(own)) {
      const unfiltered = undoPredictor(bytes, own, document)
      if (!unfiltered) return null
      bytes = unfiltered
    }
  }
  return { kind: "bytes", bytes }
}

/** Reverses PNG row filters (§7.4.4.4). TIFF predictor 2 is not supported. */
function undoPredictor(data: Buffer, parms: Dict, document: PdfDocument): Buffer | null {
  const read = (key: string) => numberOf(document.resolve(parms.get(key)))
  const predictor = read("Predictor") ?? 1
  if (predictor === 1) return data
  if (predictor < 10) return null

  const colors = read("Colors") ?? 1
  const bitsPerComponent = read("BitsPerComponent") ?? 8
  const columns = read("Columns") ?? 1
  const pixelBytes = Math.max(1, Math.ceil((colors * bitsPerComponent) / 8))
  const rowBytes = Math.ceil((colors * bitsPerComponent * columns) / 8)
  if (rowBytes < 1) return null

  const rows = Math.floor(data.length / (rowBytes + 1))
  const out = Buffer.alloc(rows * rowBytes)

  for (let row = 0; row < rows; row += 1) {
    const type = data[row * (rowBytes + 1)]
    const src = row * (rowBytes + 1) + 1
    const dst = row * rowBytes
    const above = dst - rowBytes

    switch (type) {
      case 0:
        data.copy(out, dst, src, src + rowBytes)
        break
      case 1:
        for (let i = 0; i < rowBytes; i += 1) {
          out[dst + i] = data[src + i]! + (i >= pixelBytes ? out[dst + i - pixelBytes]! : 0)
        }
        break
      case 2:
        for (let i = 0; i < rowBytes; i += 1) {
          out[dst + i] = data[src + i]! + (row > 0 ? out[above + i]! : 0)
        }
        break
      case 3:
        for (let i = 0; i < rowBytes; i += 1) {
          const left = i >= pixelBytes ? out[dst + i - pixelBytes]! : 0
          const up = row > 0 ? out[above + i]! : 0
          out[dst + i] = data[src + i]! + ((left + up) >> 1)
        }
        break
      case 4:
        for (let i = 0; i < rowBytes; i += 1) {
          const left = i >= pixelBytes ? out[dst + i - pixelBytes]! : 0
          const up = row > 0 ? out[above + i]! : 0
          const corner = row > 0 && i >= pixelBytes ? out[above + i - pixelBytes]! : 0
          const estimate = left + up - corner
          const toLeft = Math.abs(estimate - left)
          const toUp = Math.abs(estimate - up)
          const toCorner = Math.abs(estimate - corner)
          out[dst + i] =
            data[src + i]! +
            (toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner)
        }
        break
      default:
        return null
    }
  }
  return out
}

/** Device channels for a colour space, or `null` for one sharp cannot take raw. */
function channelsOf(space: Value | undefined, document: PdfDocument): 1 | 3 | 4 | null {
  const resolved = document.resolve(space)
  const name = nameOf(resolved)
  if (name === "DeviceGray" || name === "G" || name === "CalGray") return 1
  if (name === "DeviceRGB" || name === "RGB" || name === "CalRGB") return 3
  if (name === "DeviceCMYK" || name === "CMYK") return 4

  if (Array.isArray(resolved)) {
    const family = nameOf(document.resolve(resolved[0]))
    if (family === "CalGray") return 1
    if (family === "CalRGB") return 3
    if (family === "ICCBased") {
      const profile = document.resolve(resolved[1])
      const components = isDict(profile) ? numberOf(document.resolve(profile.get("N"))) : undefined
      if (components === 1 || components === 3 || components === 4) return components
    }
  }
  // Indexed, Lab, Separation, DeviceN: not worth a converter for a thumbnail.
  return null
}

/** Decoded samples to 8-bit grey or RGB pixels. */
function unpackSamples(
  data: Buffer,
  dict: Dict,
  width: number,
  height: number,
  document: PdfDocument
): { kind: "raw"; pixels: Buffer; channels: 1 | 3 } | null {
  const channels = channelsOf(dict.get("ColorSpace"), document)
  const bits = numberOf(document.resolve(dict.get("BitsPerComponent")))
  if (!channels) return null

  const decode = document.resolve(dict.get("Decode"))
  const inverted = Array.isArray(decode) && decode[0] === 1 && decode[1] === 0

  let pixels: Buffer
  if (bits === 8) {
    const expected = width * height * channels
    if (data.length < expected) return null
    pixels = Buffer.from(data.subarray(0, expected))
  } else if (bits === 1 && channels === 1) {
    // Rows are padded to whole bytes; 1 is white unless /Decode says otherwise.
    const rowBytes = Math.ceil(width / 8)
    if (data.length < rowBytes * height) return null
    pixels = Buffer.alloc(width * height)
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const bit = (data[y * rowBytes + (x >> 3)]! >> (7 - (x & 7))) & 1
        pixels[y * width + x] = bit ? 255 : 0
      }
    }
  } else {
    return null
  }

  if (inverted) {
    for (let i = 0; i < pixels.length; i += 1) pixels[i] = 255 - pixels[i]!
  }

  if (channels === 4) {
    // Naive CMYK → RGB. A thumbnail does not need a colour profile.
    const rgb = Buffer.alloc(width * height * 3)
    for (let i = 0, o = 0; i < pixels.length; i += 4, o += 3) {
      const white = 255 - pixels[i + 3]!
      rgb[o] = ((255 - pixels[i]!) * white) / 255
      rgb[o + 1] = ((255 - pixels[i + 1]!) * white) / 255
      rgb[o + 2] = ((255 - pixels[i + 2]!) * white) / 255
    }
    return { kind: "raw", pixels: rgb, channels: 3 }
  }

  return { kind: "raw", pixels, channels }
}
