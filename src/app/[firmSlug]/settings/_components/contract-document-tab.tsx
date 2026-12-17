"use client"

import * as React from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Alert02Icon, InformationCircleIcon } from "@hugeicons/core-free-icons"

import { Badge } from "@/components/reui/badge"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"
import type { useLocalAsset } from "@/hooks/use-local-asset"
import {
  REPRESENTATIVE_CIVILITIES,
  type ContractDocumentSettings,
} from "@/lib/contract-document-settings"

import { CHECKERBOARD, ImageTile } from "./image-tile"

/**
 * What the form holds for the contract block: the stored settings with the two
 * numbers as the strings their inputs hold. The signature is not here — it is
 * an uploader, staged by the workspace like the other images.
 */
export type ContractDocumentDraft = Omit<
  ContractDocumentSettings,
  "copies" | "transportAllowance" | "signature"
> & { copies: string; transportAllowance: string }

export function toDraft(
  value: ContractDocumentSettings
): ContractDocumentDraft {
  const { signature: _signature, copies, transportAllowance, ...rest } = value
  return {
    ...rest,
    copies: String(copies),
    transportAllowance:
      transportAllowance === null ? "" : String(transportAllowance),
  }
}

/** Field ids that take free text, with their label, width and hint. */
const IDENTITY_FIELDS: {
  key: keyof ContractDocumentDraft
  label: string
  placeholder: string
  wide?: boolean
}[] = [
  {
    key: "legalName",
    label: "Raison sociale",
    placeholder: "SYNERGIE PRO SN SARL",
    wide: true,
  },
  { key: "capital", label: "Capital social", placeholder: "1 000 000 FCFA" },
  { key: "rccm", label: "RCCM", placeholder: "SN DKR 2025 B 34228" },
  { key: "ninea", label: "NINEA", placeholder: "012430203 2R2" },
  {
    key: "phone",
    label: "Contact",
    placeholder: "+221 33 801 49 29 / 76 668 49 33",
  },
  {
    key: "address",
    label: "Siège social",
    placeholder: "Dakar, Sud Foire VDN, Cité Sipres/CPI Lot 55-66",
    wide: true,
  },
]

/**
 * Paramètres › Contrats — what the exported contract says about the employer.
 *
 * Three blocks, in the order the document uses them: who the employer is (the
 * « Entre les soussignés » clause and the footer), who signs for it, and
 * whether that signature and the firm's cachet are applied by the export.
 * The last two are off until an administrator turns them on here: nobody
 * exporting a contract can add either.
 */
export function ContractDocumentTab({
  value,
  onChange,
  signature,
  stampPreview,
  firmName,
}: {
  value: ContractDocumentDraft
  onChange: (patch: Partial<ContractDocumentDraft>) => void
  signature: ReturnType<typeof useLocalAsset>
  /** The cachet as staged in Apparence, or null when there is none. */
  stampPreview: string | null
  firmName: string
}) {
  const hasSignature = Boolean(signature.preview)
  const hasStamp = Boolean(stampPreview)

  // A switch whose image is removed turns itself off, so the save cannot be
  // refused for a state the operator did not ask for.
  React.useEffect(() => {
    if (!hasSignature && value.applySignature)
      onChange({ applySignature: false })
    if (!hasStamp && value.applyStamp) onChange({ applyStamp: false })
  }, [hasSignature, hasStamp, value.applySignature, value.applyStamp, onChange])

  const text = (key: keyof ContractDocumentDraft) => ({
    id: `contract-${key}`,
    value: String(value[key] ?? ""),
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      onChange({ [key]: event.target.value } as Partial<ContractDocumentDraft>),
  })

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Identité juridique</CardTitle>
          <CardDescription>
            Reprise dans la clause « Entre les soussignés » et en pied de page
            des contrats exportés. Un champ vide s&apos;imprime en pointillés, à
            compléter à la main.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          {IDENTITY_FIELDS.map((field) => (
            <Field
              key={field.key}
              className={field.wide ? "sm:col-span-2" : undefined}
            >
              <FieldLabel htmlFor={`contract-${field.key}`}>
                {field.label}
              </FieldLabel>
              <Input
                {...text(field.key)}
                placeholder={
                  field.key === "legalName"
                    ? firmName.toUpperCase()
                    : field.placeholder
                }
                autoComplete="off"
              />
              {field.key === "legalName" ? (
                <FieldDescription>
                  Avec la forme juridique. Vide : « {firmName.toUpperCase()} ».
                </FieldDescription>
              ) : null}
            </Field>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Représentant légal</CardTitle>
          <CardDescription>
            La personne qui signe les contrats au nom de l&apos;entreprise.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-[160px_minmax(0,1fr)_minmax(0,1fr)]">
          <Field>
            <FieldLabel htmlFor="contract-civility">Civilité</FieldLabel>
            <Select
              value={value.representativeCivility || null}
              items={REPRESENTATIVE_CIVILITIES.map((civility) => ({
                value: civility,
                label: civility,
              }))}
              onValueChange={(next) =>
                onChange({
                  representativeCivility: (next ??
                    "") as ContractDocumentDraft["representativeCivility"],
                })
              }
            >
              <SelectTrigger id="contract-civility" className="w-full">
                <SelectValue placeholder="—" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {REPRESENTATIVE_CIVILITIES.map((civility) => (
                    <SelectItem key={civility} value={civility}>
                      {civility}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="contract-representativeName">
              Prénom et nom
            </FieldLabel>
            <Input
              {...text("representativeName")}
              placeholder="Mame Diarra Bousso Dieng"
              autoComplete="off"
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="contract-representativeTitle">
              Qualité
            </FieldLabel>
            <Input
              {...text("representativeTitle")}
              placeholder="Gérante"
              autoComplete="off"
            />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Signature et cachet</CardTitle>
          <CardDescription>
            Facultatifs. Activés ici, ils sont apposés automatiquement dans le
            cadre « L&apos;employeur » de chaque contrat exporté ; désactivés,
            le cadre reste vierge pour une signature manuscrite.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-6 md:grid-cols-2">
          <div className="flex flex-col gap-4">
            <ImageTile
              id="contract-signature"
              title="Signature du représentant"
              usage="Signature manuscrite scannée."
              spec="PNG à fond transparent de préférence · 5 Mo max."
              asset={signature}
            />
            <ApplySwitch
              id="apply-signature"
              label="Apposer la signature sur les contrats"
              checked={value.applySignature}
              disabled={!hasSignature}
              disabledHint="Ajoutez d'abord une signature."
              onChange={(applySignature) => onChange({ applySignature })}
            />
          </div>

          <div className="flex flex-col gap-4">
            <div className="flex min-w-0 flex-col gap-2">
              <span className="text-sm font-medium">
                Cachet de l&apos;entreprise
              </span>
              <div
                className="flex h-32 items-center justify-center rounded-lg border p-2.5"
                style={hasStamp ? CHECKERBOARD : undefined}
              >
                {stampPreview ? (
                  /* eslint-disable-next-line @next/next/no-img-element -- object URL or Zipline host from env */
                  <img
                    src={stampPreview}
                    alt="Aperçu : cachet"
                    className="max-h-full max-w-full object-contain"
                  />
                ) : (
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <HugeiconsIcon
                      icon={InformationCircleIcon}
                      className="size-4"
                    />
                    Aucun cachet. Ajoutez-le dans l&apos;onglet Apparence.
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                Le même cachet que sur les autres documents, géré dans
                Apparence.
              </p>
            </div>
            <ApplySwitch
              id="apply-stamp"
              label="Apposer le cachet sur les contrats"
              checked={value.applyStamp}
              disabled={!hasStamp}
              disabledHint="Ajoutez d'abord un cachet dans Apparence."
              onChange={(applyStamp) => onChange({ applyStamp })}
            />
          </div>

          {value.applySignature || value.applyStamp ? (
            <div className="flex items-start gap-2 md:col-span-2">
              <Badge variant="warning-light" radius="full">
                <HugeiconsIcon icon={Alert02Icon} />
                Engageant
              </Badge>
              <p className="text-xs text-muted-foreground">
                Tout utilisateur autorisé à exporter un contrat obtiendra un
                document déjà{" "}
                {value.applySignature && value.applyStamp
                  ? "signé et cacheté"
                  : value.applySignature
                    ? "signé"
                    : "cacheté"}{" "}
                au nom de l&apos;entreprise.
              </p>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Rédaction</CardTitle>
          <CardDescription>
            Les valeurs reprises dans le corps du contrat.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field>
              <FieldLabel htmlFor="contract-city">Lieu de signature</FieldLabel>
              <Input {...text("city")} placeholder="Dakar" autoComplete="off" />
              <FieldDescription>« Fait à Dakar, le … »</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="contract-copies">
                Exemplaires originaux
              </FieldLabel>
              <Input
                {...text("copies")}
                type="number"
                inputMode="numeric"
                min={1}
                max={9}
                className="max-w-24 tabular-nums"
              />
              <FieldDescription>
                Imprimé en lettres et en chiffres.
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="contract-transportAllowance">
                Prime de transport
              </FieldLabel>
              <div className="flex items-center gap-2">
                <Input
                  {...text("transportAllowance")}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={500}
                  className="max-w-36 tabular-nums"
                />
                <span className="text-sm text-muted-foreground">
                  FCFA / mois
                </span>
              </div>
              <FieldDescription>
                Vide : la ligne n&apos;est pas imprimée.
              </FieldDescription>
            </Field>
          </div>
          <Separator />
          <p className="text-xs text-muted-foreground">
            Le salaire de base, la catégorie et la convention collective
            viennent de chaque contrat ; l&apos;en-tête, de l&apos;onglet
            Apparence.
          </p>
        </CardContent>
      </Card>
    </>
  )
}

function ApplySwitch({
  id,
  label,
  checked,
  disabled,
  disabledHint,
  onChange,
}: {
  id: string
  label: string
  checked: boolean
  disabled: boolean
  disabledHint: string
  onChange: (checked: boolean) => void
}) {
  return (
    <div className="flex items-start justify-between gap-3 rounded-lg border p-3">
      <div className="flex flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <span className="text-xs text-muted-foreground">
          {disabled
            ? disabledHint
            : checked
              ? "Activé"
              : "Désactivé — cadre laissé vierge."}
        </span>
      </div>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onChange(Boolean(next))}
      />
    </div>
  )
}
