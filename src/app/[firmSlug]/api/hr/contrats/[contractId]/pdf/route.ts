import { createElement } from "react"

import { isPrintableContractType } from "@/lib/contract-document-settings"
import {
  requireFirmAccess,
  requireModule,
} from "@/server/auth/require-firm-access"
import { isAccessError, statusForError } from "@/server/errors"
import { documentImages } from "@/server/pdf/images"
import { pdfResponse, renderDocument } from "@/server/pdf/render"
import { ContractPdf } from "@/server/pdf/templates/contract"
import { contractDocument } from "@/server/queries/contract-document"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * Le contrat de travail, en PDF.
 *
 * MANAGER, the same bar as creating or editing a contract: this document
 * carries the worker's identity and, when the firm has switched it on, the
 * representative's signature and the firm's cachet.
 *
 * ## Signature et cachet
 *
 * Read from the firm's settings and nowhere else. Nothing in the request can
 * ask for them, and when a switch is off the image is not even fetched — so a
 * contract exported before an administrator opts in cannot carry either.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ firmSlug: string; contractId: string }> }
) {
  const { firmSlug, contractId } = await params

  try {
    const ctx = await requireFirmAccess(firmSlug, "MANAGER")
    requireModule(ctx, "hr")

    const document = await contractDocument(ctx, contractId)
    if (!document) {
      return new Response("Contrat introuvable.", { status: 404 })
    }
    if (!isPrintableContractType(document.type)) {
      return new Response(
        "Aucun modèle d'impression pour ce type de contrat.",
        {
          status: 422,
        }
      )
    }

    const { firm, settings } = document
    const [letterhead, logo, stamp, signature] = await documentImages([
      firm.letterhead,
      firm.letterhead ? null : firm.logo,
      settings.applyStamp ? firm.stamp : null,
      settings.applySignature ? settings.signature : null,
    ])

    const buffer = await renderDocument(
      createElement(ContractPdf, {
        document,
        assets: { letterhead, logo, stamp, signature },
      })
    )

    const name = `${document.employee.lastName}-${document.employee.firstName}`
    const download = new URL(request.url).searchParams.get("download") === "1"
    return pdfResponse(
      buffer,
      `contrat-${document.employee.matricule}-${name}.pdf`,
      {
        download,
      }
    )
  } catch (error) {
    if (!isAccessError(error)) {
      console.error("Contract PDF failed", { contractId })
    }
    return new Response(null, { status: statusForError(error) })
  }
}
