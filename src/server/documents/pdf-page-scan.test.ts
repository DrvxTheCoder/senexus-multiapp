import { deflateSync } from "node:zlib"
import { describe, expect, it } from "vitest"

import { pageOneScan } from "@/server/documents/pdf-page-scan"

/**
 * Synthetic PDFs, built byte by byte, covering what copiers and PDF libraries
 * actually write. No xref table: the reader scans for objects, and a test that
 * needed one would be testing the fixture.
 */

/** Stands in for JPEG data: the reader passes it through without decoding. */
const FAKE_JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.from("not really a jpeg, but opaque to the reader \u0000ÿ endobj obj"),
  Buffer.from([0xff, 0xd9]),
])

type Part = { num: number; dict: string; stream?: Buffer }

function pdf(parts: Part[], version = "1.4"): Buffer {
  const chunks: Buffer[] = [Buffer.from(`%PDF-${version}\n%âãÏÓ\n`, "latin1")]
  for (const part of parts) {
    if (part.stream) {
      chunks.push(
        Buffer.from(`${part.num} 0 obj\n${part.dict.replace("LEN", String(part.stream.length))}\nstream\n`, "latin1"),
        part.stream,
        Buffer.from("\nendstream\nendobj\n", "latin1")
      )
    } else {
      chunks.push(Buffer.from(`${part.num} 0 obj\n${part.dict}\nendobj\n`, "latin1"))
    }
  }
  chunks.push(Buffer.from("trailer\n<< /Root 1 0 R >>\n%%EOF\n", "latin1"))
  return Buffer.concat(chunks)
}

const A4 = "[0 0 595.2 841.68]"

/** Catalog → Pages → one Page, drawing the XObjects named in `xobjects`. */
function onePage(xobjects: string, extra = "", box = A4): Part[] {
  return [
    { num: 1, dict: "<< /Type /Catalog /Pages 2 0 R >>" },
    { num: 2, dict: "<< /Type /Pages /Count 1 /Kids [3 0 R] >>" },
    {
      num: 3,
      dict: `<< /Type /Page /Parent 2 0 R /MediaBox ${box} /Resources << /XObject << ${xobjects} >> >> ${extra} >>`,
    },
  ]
}

describe("pageOneScan", () => {
  it("returns a copier's JPEG page as-is", async () => {
    const file = pdf([
      ...onePage("/Im0 4 0 R"),
      {
        num: 4,
        dict: "<< /Type /XObject /Subtype /Image /Width 1240 /Height 1753 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /DCTDecode /Length LEN >>",
        stream: FAKE_JPEG,
      },
    ])

    const scan = await pageOneScan(file)
    expect(scan).toMatchObject({ kind: "jpeg", rotate: 0 })
    expect(scan?.kind === "jpeg" && scan.bytes.equals(FAKE_JPEG)).toBe(true)
  })

  it("unwraps a JPEG that is also Flate-compressed, ignoring the scanner's masks", async () => {
    // Canon iR-ADV output: [/FlateDecode /DCTDecode], plus tiny 1-bit masks.
    const file = pdf([
      ...onePage("/Obj4 4 0 R /Obj5 5 0 R"),
      {
        num: 4,
        dict: "<< /Type /XObject /Subtype /Image /Width 1240 /Height 1753 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter [ /FlateDecode /DCTDecode ] /Length LEN >>",
        stream: deflateSync(FAKE_JPEG),
      },
      {
        num: 5,
        dict: "<< /Type /XObject /Subtype /Image /Width 24 /Height 32 /BitsPerComponent 1 /ImageMask true /Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns 24 >> /Length LEN >>",
        stream: Buffer.alloc(24),
      },
    ])

    const scan = await pageOneScan(file)
    expect(scan?.kind).toBe("jpeg")
    expect(scan?.kind === "jpeg" && scan.bytes.equals(FAKE_JPEG)).toBe(true)
  })

  it("undoes PNG predictors on raw RGB samples", async () => {
    const width = 424
    const height = 600
    const pixels = Buffer.alloc(width * height * 3)
    for (let i = 0; i < pixels.length; i += 1) pixels[i] = (i * 7) % 251

    // Every row with a different filter type, the way PNG encoders mix them.
    const rowBytes = width * 3
    const filtered = Buffer.alloc((rowBytes + 1) * height)
    for (let row = 0; row < height; row += 1) {
      const type = row % 5
      filtered[row * (rowBytes + 1)] = type
      for (let i = 0; i < rowBytes; i += 1) {
        const at = row * rowBytes + i
        const left = i >= 3 ? pixels[at - 3]! : 0
        const up = row > 0 ? pixels[at - rowBytes]! : 0
        const corner = row > 0 && i >= 3 ? pixels[at - rowBytes - 3]! : 0
        let predicted = 0
        if (type === 1) predicted = left
        if (type === 2) predicted = up
        if (type === 3) predicted = (left + up) >> 1
        if (type === 4) {
          const p = left + up - corner
          const [a, b, c] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)]
          predicted = a <= b && a <= c ? left : b <= c ? up : corner
        }
        filtered[row * (rowBytes + 1) + 1 + i] = (pixels[at]! - predicted) & 0xff
      }
    }

    const file = pdf([
      ...onePage("/Im0 4 0 R"),
      {
        num: 4,
        dict: `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /Columns ${width} >> /Length LEN >>`,
        stream: deflateSync(filtered),
      },
    ])

    const scan = await pageOneScan(file)
    expect(scan).toMatchObject({ kind: "raw", width, height, channels: 3 })
    expect(scan?.kind === "raw" && scan.pixels.equals(pixels)).toBe(true)
  })

  it("expands a 1-bit black-and-white scan to grey", async () => {
    const width = 420
    const height = 594
    const rowBytes = Math.ceil(width / 8)
    const bits = Buffer.alloc(rowBytes * height, 0xff)
    bits[0] = 0b0111_1111 // the first pixel is black

    const file = pdf([
      ...onePage("/Im0 4 0 R"),
      {
        num: 4,
        dict: `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /BitsPerComponent 1 /ColorSpace /DeviceGray /Filter /FlateDecode /Length LEN >>`,
        stream: deflateSync(bits),
      },
    ])

    const scan = await pageOneScan(file)
    expect(scan).toMatchObject({ kind: "raw", channels: 1 })
    if (scan?.kind !== "raw") throw new Error("expected raw samples")
    expect(scan.pixels[0]).toBe(0)
    expect(scan.pixels[1]).toBe(255)
    expect(scan.pixels.length).toBe(width * height)
  })

  it("finds page 1 through a compressed object stream (PDF 1.5)", async () => {
    // Catalog, page tree and page all live inside one ObjStm.
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 612 792] >>",
      "<< /Type /Page /Parent 2 0 R /Resources << /XObject << /X1 4 0 R >> >> /Rotate 90 >>",
    ]
    let offset = 0
    const header: string[] = []
    const body: string[] = []
    objects.forEach((text, i) => {
      header.push(`${i + 1} ${offset}`)
      body.push(text)
      offset += text.length + 1
    })
    const headerText = `${header.join(" ")}\n`
    const decoded = headerText + body.join("\n")

    const file = pdf(
      [
        {
          num: 5,
          dict: `<< /Type /ObjStm /N 3 /First ${headerText.length} /Filter /FlateDecode /Length LEN >>`,
          stream: deflateSync(Buffer.from(decoded, "latin1")),
        },
        {
          num: 4,
          dict: "<< /Type /XObject /Subtype /Image /Width 1275 /Height 1650 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /DCTDecode /Length LEN >>",
          stream: FAKE_JPEG,
        },
      ],
      "1.5"
    )

    const scan = await pageOneScan(file)
    // US Letter, inherited MediaBox, and the page's own rotation carried out.
    expect(scan).toMatchObject({ kind: "jpeg", rotate: 90 })
  })

  it("follows a reference to the stream length", async () => {
    const file = pdf([
      ...onePage("/Im0 4 0 R"),
      {
        num: 4,
        dict: "<< /Type /XObject /Subtype /Image /Width 1240 /Height 1753 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /DCTDecode /Length 9 0 R >>",
        stream: FAKE_JPEG,
      },
      { num: 9, dict: String(FAKE_JPEG.length) },
    ])

    const scan = await pageOneScan(file)
    expect(scan?.kind === "jpeg" && scan.bytes.equals(FAKE_JPEG)).toBe(true)
  })

  it("refuses a text page whose only image is a logo", async () => {
    const file = pdf([
      ...onePage("/Logo 4 0 R"),
      {
        num: 4,
        dict: "<< /Type /XObject /Subtype /Image /Width 180 /Height 60 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /DCTDecode /Length LEN >>",
        stream: FAKE_JPEG,
      },
    ])

    expect(await pageOneScan(file)).toBeNull()
  })

  it("refuses a large image that is not shaped like the page", async () => {
    // A landscape photo pasted into a portrait letter is not the page.
    const file = pdf([
      ...onePage("/Photo 4 0 R"),
      {
        num: 4,
        dict: "<< /Type /XObject /Subtype /Image /Width 1600 /Height 1000 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /DCTDecode /Length LEN >>",
        stream: FAKE_JPEG,
      },
    ])

    expect(await pageOneScan(file)).toBeNull()
  })

  it("refuses encodings sharp cannot finish", async () => {
    const file = pdf([
      ...onePage("/Im0 4 0 R"),
      {
        num: 4,
        dict: "<< /Type /XObject /Subtype /Image /Width 1240 /Height 1753 /BitsPerComponent 1 /ColorSpace /DeviceGray /Filter /JBIG2Decode /Length LEN >>",
        stream: Buffer.alloc(64),
      },
    ])

    expect(await pageOneScan(file)).toBeNull()
  })

  it("refuses an encrypted file", async () => {
    const file = Buffer.concat([
      pdf([
        ...onePage("/Im0 4 0 R"),
        {
          num: 4,
          dict: "<< /Type /XObject /Subtype /Image /Width 1240 /Height 1753 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /DCTDecode /Length LEN >>",
          stream: FAKE_JPEG,
        },
      ]),
      Buffer.from("trailer\n<< /Root 1 0 R /Encrypt 10 0 R >>\n", "latin1"),
    ])

    expect(await pageOneScan(file)).toBeNull()
  })

  it("refuses a decompression bomb instead of inflating it", async () => {
    // ~100 MB of zeros in a few hundred KB: past the 64 MB cap.
    const bomb = deflateSync(Buffer.alloc(100 * 1024 * 1024), { level: 9 })
    const file = pdf([
      ...onePage("/Im0 4 0 R"),
      {
        num: 4,
        dict: "<< /Type /XObject /Subtype /Image /Width 4000 /Height 5657 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /FlateDecode /Length LEN >>",
        stream: bomb,
      },
    ])

    expect(await pageOneScan(file)).toBeNull()
  })

  it("answers null, never throws, for anything that is not a PDF", async () => {
    expect(await pageOneScan(Buffer.from("<html>not found</html>"))).toBeNull()
    expect(await pageOneScan(Buffer.alloc(0))).toBeNull()
    expect(await pageOneScan(Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog /Pages"))).toBeNull()
    expect(await pageOneScan(Buffer.from("%PDF-1.7\n1 0 obj << /A [[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[ >>"))).toBeNull()
  })
})
