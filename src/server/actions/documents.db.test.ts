import { randomBytes } from "node:crypto"

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

// The session layer reaches next-auth; the caller is supplied directly instead.
vi.mock("@/server/auth/require-firm-access", () => ({
  getSession: vi.fn(),
  requireFirmAccess: vi.fn(),
  requireHoldingAccess: vi.fn(),
  requireModule: vi.fn(),
}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
// Storage is the one thing never touched for real: these are Zipline calls.
vi.mock("@/server/storage/zipline", () => ({
  DOCUMENT_MIME: ["application/pdf", "image/jpeg", "image/jpg", "image/png"],
  uploadDocument: vi.fn(),
  safeDeleteFile: vi.fn(),
}))

import { db } from "@/lib/db"
import { updateEmployeeDocument } from "@/server/actions/documents"
import { requireFirmAccess } from "@/server/auth/require-firm-access"
import { safeDeleteFile, uploadDocument } from "@/server/storage/zipline"
import { databaseAvailable } from "@/test/pharmacy-fixture"

/**
 * Editing and replacing an employee document, against the real database.
 *
 * What is proved is about rows and ordering: the old file is deleted only once
 * the row pointing at the new one has committed, a failed write deletes the
 * new upload instead, and a replaced piece loses its verification.
 *
 * Skipped when no local database is reachable (CI without Postgres).
 */

const available = await databaseAvailable()

const OLD_URL = "https://storage.test/u/old-scan.pdf"

type Fixture = {
  holdingId: string
  firmId: string
  slug: string
  userId: string
  employeeId: string
  otherFirmId: string
}

let fixture: Fixture | undefined

async function build(): Promise<Fixture> {
  const tag = randomBytes(5).toString("hex")
  const holding = await db.holding.create({ data: { name: `test-docs-${tag}` } })
  const firm = await db.firm.create({
    data: { holdingId: holding.id, name: `RH test ${tag}`, slug: `test-docs-${tag}` },
  })
  const otherFirm = await db.firm.create({
    data: { holdingId: holding.id, name: `Autre ${tag}`, slug: `test-docs-other-${tag}` },
  })
  const user = await db.user.create({
    data: { email: `rh-${tag}@test.invalid`, name: "Gestionnaire Test" },
  })
  const employee = await db.employee.create({
    data: {
      firmId: firm.id,
      firstName: "Awa",
      lastName: "Diop",
      matricule: `T${tag}`,
      hireDate: new Date("2024-01-01"),
    },
  })

  vi.mocked(requireFirmAccess).mockResolvedValue({
    userId: user.id,
    userName: "Gestionnaire Test",
    userEmail: user.email,
    firm: { slug: firm.slug },
    firmId: firm.id,
    role: "MANAGER",
    assignedClientIds: null,
  } as never)

  return {
    holdingId: holding.id,
    firmId: firm.id,
    slug: firm.slug,
    userId: user.id,
    employeeId: employee.id,
    otherFirmId: otherFirm.id,
  }
}

async function destroy(f: Fixture | undefined) {
  if (!f) return
  await db.auditLog.deleteMany({ where: { firmId: { in: [f.firmId, f.otherFirmId] } } })
  // Employees and their documents go with the firm (cascade).
  await db.firm.deleteMany({ where: { id: { in: [f.firmId, f.otherFirmId] } } })
  await db.holding.delete({ where: { id: f.holdingId } })
  await db.user.delete({ where: { id: f.userId } })
}

async function piece(overrides: { firmId?: string; employeeId?: string; fileSize?: number } = {}) {
  const f = fixture!
  let employeeId = overrides.employeeId ?? f.employeeId
  if (overrides.firmId && !overrides.employeeId) {
    const stranger = await db.employee.create({
      data: {
        firmId: overrides.firmId,
        firstName: "Moussa",
        lastName: "Sow",
        matricule: `X${randomBytes(3).toString("hex")}`,
        hireDate: new Date("2024-01-01"),
      },
    })
    employeeId = stranger.id
  }
  return db.employeeDocument.create({
    data: {
      employeeId,
      firmId: overrides.firmId ?? f.firmId,
      documentType: "PASSPORT",
      fileName: "old-scan.pdf",
      storageKey: "firm/employees/T/old-scan.pdf",
      fileUrl: OLD_URL,
      fileSize: overrides.fileSize ?? 50_000,
      mimeType: "application/pdf",
      uploadedBy: f.userId,
      description: "Passeport 2016",
      expiryDate: new Date("2026-01-01T12:00:00Z"),
      isVerified: true,
      verifiedBy: f.userId,
      verifiedAt: new Date(),
    },
  })
}

const pdf = (name = "new-scan.pdf", bytes = 2048) =>
  new File([new Uint8Array(bytes)], name, { type: "application/pdf" })

function stubUpload(size = 2048, url = "https://storage.test/u/new-scan.pdf") {
  vi.mocked(uploadDocument).mockResolvedValue({
    url,
    storageKey: "firm/employees/T/123-new-scan.pdf",
    size,
    mimeType: "application/pdf",
    fileName: "123-new-scan.pdf",
  })
}

describe.skipIf(!available)("updateEmployeeDocument", () => {
  beforeAll(async () => {
    fixture = await build()
  })

  afterAll(async () => {
    await destroy(fixture)
    await db.$disconnect()
  })

  beforeEach(() => {
    vi.mocked(uploadDocument).mockReset()
    vi.mocked(safeDeleteFile).mockReset()
    vi.mocked(safeDeleteFile).mockResolvedValue(undefined)
  })

  it("edits the details and leaves the file and its verification alone", async () => {
    const before = await piece()

    const result = await updateEmployeeDocument({
      firmSlug: fixture!.slug,
      id: before.id,
      documentType: "ID_CARD",
      description: "  CNI renouvelée  ",
      expiryDate: "2031-07-01",
    })

    expect(result).toEqual({ ok: true, data: { id: before.id, replaced: false } })
    const after = await db.employeeDocument.findUniqueOrThrow({ where: { id: before.id } })
    expect(after).toMatchObject({
      documentType: "ID_CARD",
      description: "CNI renouvelée",
      fileUrl: OLD_URL,
      fileName: "old-scan.pdf",
      isVerified: true,
    })
    expect(after.expiryDate?.toISOString().slice(0, 10)).toBe("2031-07-01")
    expect(uploadDocument).not.toHaveBeenCalled()
    expect(safeDeleteFile).not.toHaveBeenCalled()
  })

  it("replaces the file, resets verification, and deletes the old file only after commit", async () => {
    const before = await piece()
    stubUpload()

    // What the row says at the moment the old file is deleted.
    let rowUrlAtDelete: string | null | undefined
    vi.mocked(safeDeleteFile).mockImplementation(async (url) => {
      if (url === OLD_URL) {
        rowUrlAtDelete = (await db.employeeDocument.findUnique({ where: { id: before.id } }))
          ?.fileUrl
      }
    })

    const result = await updateEmployeeDocument({
      firmSlug: fixture!.slug,
      id: before.id,
      documentType: "PASSPORT",
      description: "Passeport 2026",
      expiryDate: "2036-01-01",
      file: pdf(),
    })

    expect(result).toEqual({ ok: true, data: { id: before.id, replaced: true } })
    const after = await db.employeeDocument.findUniqueOrThrow({ where: { id: before.id } })
    expect(after).toMatchObject({
      fileName: "new-scan.pdf",
      fileUrl: "https://storage.test/u/new-scan.pdf",
      storageKey: "firm/employees/T/123-new-scan.pdf",
      fileSize: 2048,
      isVerified: false,
      verifiedBy: null,
      verifiedAt: null,
    })

    expect(safeDeleteFile).toHaveBeenCalledExactlyOnceWith(OLD_URL)
    // Committed first: a reader at delete time already sees the new file.
    expect(rowUrlAtDelete).toBe("https://storage.test/u/new-scan.pdf")

    const trail = await db.auditLog.findFirst({
      where: { entityId: before.id, action: "REPLACE" },
    })
    expect(trail?.metadata).toMatchObject({ previousFileName: "old-scan.pdf", fileName: "new-scan.pdf" })
  })

  it("deletes the new upload, not the old file, when the row cannot be written", async () => {
    const before = await piece()
    // An Int column cannot hold this, so the update fails after the upload.
    stubUpload(3_000_000_000, "https://storage.test/u/orphan.pdf")

    const result = await updateEmployeeDocument({
      firmSlug: fixture!.slug,
      id: before.id,
      documentType: "PASSPORT",
      file: pdf(),
    })

    expect(result.ok).toBe(false)
    expect(safeDeleteFile).toHaveBeenCalledExactlyOnceWith("https://storage.test/u/orphan.pdf")
    const after = await db.employeeDocument.findUniqueOrThrow({ where: { id: before.id } })
    expect(after.fileUrl).toBe(OLD_URL)
    expect(after.isVerified).toBe(true)
  })

  it("counts a replacement in place of the old file against the quota", async () => {
    // Alone, this file nearly fills the 100 MB quota; swapping it must not.
    const before = await piece({ fileSize: 104_000_000 })
    stubUpload(1_000_000)

    const result = await updateEmployeeDocument({
      firmSlug: fixture!.slug,
      id: before.id,
      documentType: "PASSPORT",
      file: pdf("lighter.pdf", 1_000_000),
    })

    expect(result.ok).toBe(true)
  })

  it("refuses a file type the uploader refuses, before storing anything", async () => {
    const before = await piece()

    const result = await updateEmployeeDocument({
      firmSlug: fixture!.slug,
      id: before.id,
      documentType: "PASSPORT",
      file: new File([new Uint8Array(16)], "fiche.docx", {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      }),
    })

    expect(result).toMatchObject({ ok: false, fieldErrors: { file: expect.any(Array) } })
    expect(uploadDocument).not.toHaveBeenCalled()
  })

  it("cannot reach another firm's document", async () => {
    const foreign = await piece({ firmId: fixture!.otherFirmId })

    const result = await updateEmployeeDocument({
      firmSlug: fixture!.slug,
      id: foreign.id,
      documentType: "OTHER",
      file: pdf(),
    })

    expect(result).toMatchObject({ ok: false, message: "Pièce introuvable." })
    expect(uploadDocument).not.toHaveBeenCalled()
    const untouched = await db.employeeDocument.findUniqueOrThrow({ where: { id: foreign.id } })
    expect(untouched.documentType).toBe("PASSPORT")
  })
})
