"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useForm, useWatch } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Alert02Icon,
  Copy01Icon,
  LockIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons"

import { resolveAssets } from "@/components/forms/resolve-asset"
import { FormMessage } from "@/components/forms/form-field"
import { SaveBar } from "@/components/forms/save-bar"
import { useActionForm } from "@/components/forms/use-action-form"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Separator } from "@/components/ui/separator"
import { Panel } from "@/components/panel"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useLocalAsset } from "@/hooks/use-local-asset"
import { THEME_PRESETS } from "@/lib/forms/admin-schemas"
import {
  firmIdentityFormSchema,
  type FirmIdentityFormInput,
  type FirmManagedRole,
} from "@/lib/forms/settings-schemas"
import { initials } from "@/lib/format"
import { notify } from "@/lib/toast"
import { cn } from "@/lib/utils"
import { saveFirmSettings } from "@/server/actions/firm-settings"

import {
  ContractDocumentTab,
  toDraft,
  type ContractDocumentDraft,
} from "./contract-document-tab"
import { DeadlinesTab } from "./deadlines-tab"
import { ImageTile } from "./image-tile"
import { MembersTab } from "./members-tab"
import { ModulesTab } from "./modules-tab"
import {
  GROUP_DEFAULT_COLOR,
  HR_ONLY_TABS,
  SETTINGS_TABS,
  type FirmFacts,
  type MemberRow,
  type ModuleRow,
  type SavedSettings,
  type SettingsTab,
} from "./types"

const FULL_HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i

/** The draft's two numeric inputs back to what the action stores. */
function contractPayload(draft: ContractDocumentDraft, signature: string | null) {
  const copies = Number.parseInt(draft.copies, 10)
  const transport = draft.transportAllowance.trim()
  return {
    ...draft,
    copies: Number.isFinite(copies) ? copies : 0,
    transportAllowance: transport === "" ? null : Number(transport),
    signature,
  }
}

/** True when the draft reads differently from what is stored. */
function contractDraftChanged(draft: ContractDocumentDraft, saved: SavedSettings["contractDocument"]) {
  const now = contractPayload(draft, saved.signature)
  return (Object.keys(now) as (keyof typeof now)[]).some((key) => {
    const a = now[key]
    const b = saved[key]
    return typeof a === "string" && typeof b === "string" ? a.trim() !== b : a !== b
  })
}

/** Trims every free-text field of the contract block. */
function trimContract<T extends ReturnType<typeof contractPayload>>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => [key, typeof v === "string" ? v.trim() : v])
  ) as T
}

/* -------------------------------------------------------------------------- */
/*  Colour helpers                                                            */
/* -------------------------------------------------------------------------- */

function expandHex(hex: string): string {
  const raw = hex.replace("#", "")
  return raw.length === 3 ? raw.split("").map((c) => c + c).join("") : raw
}

/** WCAG contrast of white text on `hex`. */
function whiteContrast(hex: string): number {
  const raw = expandHex(hex)
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(raw.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return 1.05 / (luminance + 0.05)
}

/* -------------------------------------------------------------------------- */
/*  The workspace                                                             */
/* -------------------------------------------------------------------------- */

/**
 * The whole settings page as one staged edit.
 *
 * Every tab stages into this component's state; one save bar commits it all
 * through `saveFirmSettings`, in one transaction. Tabs are bound to `?tab=` so
 * a section can be linked to, without a navigation that would drop what is
 * staged. A dot on a tab says it holds unsaved changes.
 *
 * "Saved" values are the server's props overlaid with what this component
 * last committed, so the bar disappears the moment a save lands rather than
 * after the refresh that follows it.
 */
export function SettingsWorkspace({
  firmSlug,
  firmId,
  firm,
  saved: savedProps,
  modules,
  members,
  candidates,
  distribution,
  initialTab,
  header,
}: {
  /** The record header above the tab strip, rendered by the page. */
  header: React.ReactNode
  firmSlug: string
  firmId: string
  firm: FirmFacts
  saved: SavedSettings
  modules: ModuleRow[]
  members: MemberRow[]
  candidates: { id: string; label: string }[]
  distribution: { days: number; count: number }[]
  initialTab: SettingsTab
}) {
  const router = useRouter()
  const [tab, setTab] = React.useState<SettingsTab>(initialTab)

  function selectTab(next: SettingsTab) {
    setTab(next)
    const url = new URL(window.location.href)
    url.searchParams.set("tab", next)
    window.history.replaceState(null, "", url)
  }

  /* ---- Saved baselines ------------------------------------------------- */

  const [saved, setSaved] = React.useState<SavedSettings>(savedProps)
  const [committedModules, setCommittedModules] = React.useState<Record<string, boolean>>({})
  const [committedRoles, setCommittedRoles] = React.useState<Record<string, string>>({})

  const savedModules = React.useMemo(
    () => ({
      ...Object.fromEntries(modules.map((row) => [row.id, row.enabled])),
      ...committedModules,
    }),
    [modules, committedModules]
  )
  const savedRoles = React.useMemo(
    () => ({
      ...Object.fromEntries(members.map((member) => [member.userId, member.role])),
      ...committedRoles,
    }),
    [members, committedRoles]
  )

  /* ---- Staged state ----------------------------------------------------- */

  const form = useForm<FirmIdentityFormInput>({
    resolver: zodResolver(firmIdentityFormSchema),
    defaultValues: {
      name: savedProps.name,
      themeColor: savedProps.themeColor,
      matriculePrefix: firm.hasHr ? savedProps.matriculePrefix : undefined,
    },
  })
  const logo = useLocalAsset(savedProps.logo)
  const letterhead = useLocalAsset(savedProps.letterhead)
  const stamp = useLocalAsset(savedProps.stamp)
  const signature = useLocalAsset(savedProps.contractDocument.signature)
  const [contractDraft, setContractDraft] = React.useState<ContractDocumentDraft>(() =>
    toDraft(savedProps.contractDocument)
  )
  const patchContractDraft = React.useCallback(
    (patch: Partial<ContractDocumentDraft>) => setContractDraft((prev) => ({ ...prev, ...patch })),
    []
  )
  const [stagedModules, setStagedModules] = React.useState<Record<string, boolean>>({})
  const [stagedRoles, setStagedRoles] = React.useState<Record<string, FirmManagedRole>>({})
  const [threshold, setThreshold] = React.useState(savedProps.alertThreshold)

  const currentModules = { ...savedModules, ...stagedModules }
  const currentRoles: Record<string, string> = { ...savedRoles, ...stagedRoles }

  const [name = "", themeColor = "", matriculePrefix = ""] = useWatch({
    control: form.control,
    name: ["name", "themeColor", "matriculePrefix"],
  })

  /* ---- What differs, per tab ------------------------------------------- */

  const assetChanged = (asset: ReturnType<typeof useLocalAsset>, stored: string | null) =>
    Boolean(asset.value.file) || asset.value.url !== stored

  const moduleChanges = modules
    .filter((row) => currentModules[row.id] !== savedModules[row.id])
    .map((row) => ({ moduleId: row.id, isEnabled: currentModules[row.id] ?? false }))
  const roleChanges = members
    .filter((member) => currentRoles[member.userId] !== savedRoles[member.userId])
    .map((member) => ({
      userId: member.userId,
      role: currentRoles[member.userId] as FirmManagedRole,
    }))

  const dirty: Record<SettingsTab, number> = {
    general:
      Number(name.trim() !== saved.name) +
      Number(firm.hasHr && matriculePrefix.toUpperCase() !== saved.matriculePrefix),
    appearance:
      Number(themeColor.toLowerCase() !== saved.themeColor) +
      Number(assetChanged(logo, saved.logo)) +
      Number(assetChanged(letterhead, saved.letterhead)) +
      Number(assetChanged(stamp, saved.stamp)),
    modules: moduleChanges.length,
    members: roleChanges.length,
    deadlines: Number(firm.hasHr && threshold !== saved.alertThreshold),
    contracts: firm.hasHr
      ? Number(contractDraftChanged(contractDraft, saved.contractDocument)) +
        Number(assetChanged(signature, saved.contractDocument.signature))
      : 0,
  }
  const changes = Object.values(dirty).reduce((sum, n) => sum + n, 0)

  /* ---- Save ------------------------------------------------------------- */

  const committing = React.useRef<{
    saved: SavedSettings
    modules: Record<string, boolean>
    roles: Record<string, string>
  } | null>(null)

  const action = useActionForm(
    form,
    async (values: FirmIdentityFormInput) => {
      const images = await resolveAssets(
        {
          logo: { value: logo.value, kind: "firm-logo" },
          letterhead: { value: letterhead.value, kind: "firm-letterhead" },
          stamp: { value: stamp.value, kind: "firm-stamp" },
          signature: { value: signature.value, kind: "firm-signature" },
        },
        firmId
      )
      if (!images.ok) return { ok: false as const, message: images.message }

      // Sent only when the tab holds a change: an untouched block is left
      // exactly as stored.
      const contractDocument = dirty.contracts
        ? trimContract(contractPayload(contractDraft, images.urls.signature))
        : undefined

      committing.current = {
        saved: {
          name: values.name.trim(),
          themeColor: values.themeColor.toLowerCase(),
          matriculePrefix: (values.matriculePrefix ?? "").toUpperCase(),
          logo: images.urls.logo,
          letterhead: images.urls.letterhead,
          stamp: images.urls.stamp,
          alertThreshold: threshold,
          contractDocument: contractDocument ?? saved.contractDocument,
        },
        modules: Object.fromEntries(moduleChanges.map((c) => [c.moduleId, c.isEnabled])),
        roles: Object.fromEntries(roleChanges.map((c) => [c.userId, c.role])),
      }

      return saveFirmSettings({
        firmSlug,
        ...values,
        matriculePrefix: firm.hasHr ? values.matriculePrefix : undefined,
        logo: images.urls.logo ?? "",
        letterhead: images.urls.letterhead ?? "",
        stamp: images.urls.stamp ?? "",
        modules: moduleChanges,
        roles: roleChanges,
        alertThreshold: dirty.deadlines ? threshold : undefined,
        contractDocument: contractDocument
          ? { ...contractDocument, signature: contractDocument.signature ?? "" }
          : undefined,
      })
    },
    {
      success: "Paramètres enregistrés.",
      onSuccess: () => {
        const next = committing.current
        if (next) {
          setSaved(next.saved)
          setCommittedModules((prev) => ({ ...prev, ...next.modules }))
          setCommittedRoles((prev) => ({ ...prev, ...next.roles }))
          setStagedModules({})
          setStagedRoles({})
          form.reset({
            name: next.saved.name,
            themeColor: next.saved.themeColor,
            matriculePrefix: firm.hasHr ? next.saved.matriculePrefix : undefined,
          })
          logo.set({ url: next.saved.logo, file: null })
          letterhead.set({ url: next.saved.letterhead, file: null })
          stamp.set({ url: next.saved.stamp, file: null })
          signature.set({ url: next.saved.contractDocument.signature, file: null })
          setContractDraft(toDraft(next.saved.contractDocument))
        }
        // Theme colour and modules are applied by the firm layout.
        router.refresh()
      },
    }
  )

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    await action.submit(event)
    // A field error on a tab that is not showing would read as a dead button.
    const errors = form.formState.errors
    if (errors.name || errors.matriculePrefix) selectTab("general")
    else if (errors.themeColor) selectTab("appearance")
  }

  function cancel() {
    form.reset({
      name: saved.name,
      themeColor: saved.themeColor,
      matriculePrefix: firm.hasHr ? saved.matriculePrefix : undefined,
    })
    logo.set({ url: saved.logo, file: null })
    letterhead.set({ url: saved.letterhead, file: null })
    stamp.set({ url: saved.stamp, file: null })
    signature.set({ url: saved.contractDocument.signature, file: null })
    setContractDraft(toDraft(saved.contractDocument))
    setStagedModules({})
    setStagedRoles({})
    setThreshold(saved.alertThreshold)
    action.reset()
  }

  const tabs = SETTINGS_TABS.filter((entry) => firm.hasHr || !HR_ONLY_TABS.includes(entry.id))
  const activeModules = modules.filter((row) => currentModules[row.id]).length
  const counts: Partial<Record<SettingsTab, string>> = {
    modules: `${activeModules}/${modules.length}`,
    members: String(members.length),
  }

  return (
    <>
      <form id="firm-settings-form" onSubmit={onSubmit} noValidate>
        <Tabs className="gap-0" value={tab} onValueChange={(value) => selectTab(value as SettingsTab)}>
          {/* The same anatomy as an employee record: one panel holding the
              header and, along its bottom edge, the tab strip. The strip never
              shows a scrollbar: the underline sits inside each trigger and
              horizontal scrolling on a phone has no visible bar. */}
          <Panel padded={false} className="mb-3.5">
            {header}
            <TabsList
              variant="line"
              className="w-full justify-start gap-0.5 overflow-x-auto overflow-y-hidden rounded-none border-t border-line p-0 px-[15px] group-data-horizontal/tabs:h-auto! [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              {tabs.map((entry) => (
                <TabsTrigger
                  key={entry.id}
                  value={entry.id}
                  className="h-auto flex-none rounded-none border-0 px-2.5 py-2 text-[12.5px] font-normal text-ink-2 hover:text-ink data-active:font-medium data-active:text-ink group-data-horizontal/tabs:after:bottom-0! after:bg-brand"
                >
                  {entry.label}
                  {counts[entry.id] ? (
                    <span className="text-ink-3 tabular-nums">({counts[entry.id]})</span>
                  ) : null}
                  {dirty[entry.id] > 0 ? (
                    <span
                      className="size-1.5 rounded-full bg-warning"
                      title="Modifications non enregistrées"
                    >
                      <span className="sr-only">Modifications non enregistrées</span>
                    </span>
                  ) : null}
                </TabsTrigger>
              ))}
            </TabsList>
          </Panel>

          {/* Panels stay mounted: an uploader's chosen file must survive a
              visit to another tab. */}
          <TabsContent value="general" keepMounted className="flex flex-col gap-4 data-hidden:hidden">
            <GeneralTab form={form} firm={firm} />
          </TabsContent>

          <TabsContent value="appearance" keepMounted className="flex flex-col gap-4 data-hidden:hidden">
            <BrandColorCard
              value={themeColor}
              onChange={(value) => form.setValue("themeColor", value, { shouldValidate: true })}
              error={form.formState.errors.themeColor?.message}
              register={form.register("themeColor")}
              firmName={name.trim() || saved.name}
              logoPreview={logo.preview}
            />
            <Card>
              <CardHeader>
                <CardTitle>Images des documents</CardTitle>
                <CardDescription>
                  Utilisées dans l&apos;application et sur les documents imprimés.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4 md:grid-cols-3">
                <ImageTile
                  id="logo"
                  title="Logo"
                  usage="Barre latérale et documents."
                  spec="PNG, JPEG ou WebP · 256 × 256 px conseillé · 5 Mo max."
                  asset={logo}
                />
                <ImageTile
                  id="letterhead"
                  title="En-tête"
                  usage="Haut des documents imprimés."
                  spec="PNG, JPEG ou WebP · 1200 × 200 px conseillé · 5 Mo max."
                  asset={letterhead}
                />
                <ImageTile
                  id="stamp"
                  title="Cachet"
                  usage="Cachet de l'entreprise, au bas des documents signés."
                  spec="PNG à fond transparent de préférence · 5 Mo max."
                  asset={stamp}
                />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="modules" keepMounted className="data-hidden:hidden">
            <ModulesTab
              modules={modules}
              current={currentModules}
              memberCount={members.length}
              onChange={(next) =>
                setStagedModules(
                  Object.fromEntries(
                    Object.entries(next).filter(([id, on]) => savedModules[id] !== on)
                  )
                )
              }
            />
          </TabsContent>

          <TabsContent value="members" keepMounted className="data-hidden:hidden">
            <MembersTab
              firmSlug={firmSlug}
              members={members}
              candidates={candidates}
              roles={currentRoles}
              savedRoles={savedRoles}
              onRoleChange={(userId, role) =>
                setStagedRoles((prev) => {
                  const next = { ...prev }
                  if (savedRoles[userId] === role) delete next[userId]
                  else next[userId] = role
                  return next
                })
              }
            />
          </TabsContent>

          {firm.hasHr ? (
            <TabsContent value="deadlines" keepMounted className="data-hidden:hidden">
              <DeadlinesTab
                firmSlug={firmSlug}
                distribution={distribution}
                value={threshold}
                saved={saved.alertThreshold}
                onChange={setThreshold}
              />
            </TabsContent>
          ) : null}

          {firm.hasHr ? (
            <TabsContent value="contracts" keepMounted className="flex flex-col gap-4 data-hidden:hidden">
              <ContractDocumentTab
                value={contractDraft}
                onChange={patchContractDraft}
                signature={signature}
                stampPreview={stamp.preview}
                firmName={name.trim() || saved.name}
              />
            </TabsContent>
          ) : null}
        </Tabs>

        {action.tone === "error" && action.message ? (
          <div className="mt-4">
            <FormMessage tone="error">{action.message}</FormMessage>
          </div>
        ) : null}
      </form>

      <SaveBar
        changes={changes}
        visible={changes > 0 || action.pending}
        pending={action.pending}
        onCancel={cancel}
        formId="firm-settings-form"
      />
    </>
  )
}

/* -------------------------------------------------------------------------- */
/*  Général                                                                   */
/* -------------------------------------------------------------------------- */

function GeneralTab({
  form,
  firm,
}: {
  form: ReturnType<typeof useForm<FirmIdentityFormInput>>
  firm: FirmFacts
}) {
  const errors = form.formState.errors

  async function copySlug() {
    try {
      await navigator.clipboard.writeText(firm.slug)
      notify.success("Identifiant copié.")
    } catch {
      notify.error("Copie impossible. Sélectionnez l'identifiant à la main.")
    }
  }

  const stats = [
    { value: firm.employees.toLocaleString("fr-FR"), label: "employés" },
    { value: firm.contracts.toLocaleString("fr-FR"), label: "contrats" },
    { value: firm.clients.toLocaleString("fr-FR"), label: "clients" },
    { value: firm.createdAt, label: "date de création", small: true },
  ]

  return (
    <>
      <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {stats.map((stat) => (
          <Card key={stat.label} size="sm">
            <CardContent className="flex flex-col gap-0.5">
              <dd
                className={cn(
                  "font-semibold tracking-tight tabular-nums",
                  stat.small ? "text-base leading-7" : "text-2xl"
                )}
              >
                {stat.value}
              </dd>
              <dt className="order-last text-xs text-muted-foreground">{stat.label}</dt>
            </CardContent>
          </Card>
        ))}
      </dl>

      <Card>
        <CardHeader>
          <CardTitle>Entreprise</CardTitle>
          <CardDescription>Nom et numérotation de la filiale dans le groupe.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={errors.name ? true : undefined}>
              <FieldLabel htmlFor="name">
                Nom de l&apos;entreprise
                <span aria-hidden className="text-destructive">*</span>
              </FieldLabel>
              <Input
                id="name"
                autoComplete="organization"
                aria-invalid={errors.name ? true : undefined}
                {...form.register("name")}
              />
              <FieldError>{errors.name?.message}</FieldError>
            </Field>

            {firm.hasHr ? (
              <Field data-invalid={errors.matriculePrefix ? true : undefined}>
                <FieldLabel htmlFor="matriculePrefix">Préfixe des matricules</FieldLabel>
                <Input
                  id="matriculePrefix"
                  maxLength={4}
                  autoComplete="off"
                  placeholder={firm.derivedPrefix}
                  aria-invalid={errors.matriculePrefix ? true : undefined}
                  className="mono max-w-40 uppercase"
                  {...form.register("matriculePrefix")}
                />
                {errors.matriculePrefix ? (
                  <FieldError>{errors.matriculePrefix.message}</FieldError>
                ) : (
                  <FieldDescription>
                    1 à 4 lettres. Vide : « {firm.derivedPrefix} », tiré de l&apos;identifiant.
                  </FieldDescription>
                )}
              </Field>
            ) : null}
          </div>

          <Separator />

          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-0.5">
              <h3 className="text-sm font-semibold">Identification</h3>
              <p className="text-xs text-muted-foreground">
                Ces valeurs sont gérées au niveau du groupe et ne peuvent pas être
                modifiées ici.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="slug">Identifiant</FieldLabel>
                <InputGroup>
                  <InputGroupInput
                    id="slug"
                    value={firm.slug}
                    readOnly
                    className="mono"
                    aria-describedby="slug-hint"
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton onClick={copySlug} aria-label="Copier l'identifiant">
                      <HugeiconsIcon icon={Copy01Icon} />
                      Copier
                    </InputGroupButton>
                  </InputGroupAddon>
                </InputGroup>
                <FieldDescription id="slug-hint">
                  Utilisé dans les adresses. Modifiable depuis l&apos;
                  <Link href="/admin/firms" className="font-medium text-foreground underline underline-offset-4">
                    administration du groupe
                  </Link>
                  .
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="holding">Groupe</FieldLabel>
                <InputGroup>
                  <InputGroupInput id="holding" value={firm.holdingName} readOnly />
                  <InputGroupAddon align="inline-end">
                    <HugeiconsIcon icon={LockIcon} aria-hidden />
                  </InputGroupAddon>
                </InputGroup>
              </Field>
            </div>
          </div>
        </CardContent>
      </Card>
    </>
  )
}

/* -------------------------------------------------------------------------- */
/*  Apparence — colour                                                        */
/* -------------------------------------------------------------------------- */

function BrandColorCard({
  value,
  onChange,
  error,
  register,
  firmName,
  logoPreview,
}: {
  value: string
  onChange: (value: string) => void
  error?: string
  register: ReturnType<ReturnType<typeof useForm<FirmIdentityFormInput>>["register"]>
  firmName: string
  logoPreview: string | null
}) {
  const valid = FULL_HEX.test(value)
  // "" is the group's default; anything mid-typing keeps the last good colour.
  const effective = valid ? `#${expandHex(value)}` : GROUP_DEFAULT_COLOR
  const ratio = whiteContrast(effective)
  const readable = ratio >= 4.5
  const selected = value ? value.toLowerCase() : GROUP_DEFAULT_COLOR

  return (
    <Card>
      <CardHeader>
        <CardTitle>Couleur de marque</CardTitle>
        <CardDescription>
          Appliquée à toute l&apos;application pour cette entreprise, après enregistrement.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <span id="swatches-label" className="text-sm font-medium">
              Couleur
            </span>
            <div role="radiogroup" aria-labelledby="swatches-label" className="flex flex-wrap gap-2.5">
              {THEME_PRESETS.map((preset) => {
                const checked = selected === preset.value
                const isDefault = preset.value === GROUP_DEFAULT_COLOR
                const label = isDefault ? `${preset.label} (par défaut)` : preset.label
                return (
                  <button
                    key={preset.value}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    aria-label={label}
                    title={label}
                    onClick={() => onChange(isDefault ? "" : preset.value)}
                    className={cn(
                      "grid size-9 place-items-center rounded-full border-2 border-card text-white ring-1 ring-border transition-[box-shadow,transform] hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none",
                      checked && "ring-2 ring-foreground"
                    )}
                    style={{ background: preset.value }}
                  >
                    {checked ? <HugeiconsIcon icon={Tick02Icon} className="size-4" strokeWidth={2.5} /> : null}
                  </button>
                )
              })}
            </div>
          </div>

          <Field data-invalid={error ? true : undefined}>
            <FieldLabel htmlFor="themeColor">Couleur personnalisée</FieldLabel>
            <div className="flex flex-wrap items-center gap-2">
              <label
                className="relative size-8 shrink-0 cursor-pointer overflow-hidden rounded-lg border"
                style={{ background: effective }}
                title="Choisir une couleur personnalisée"
              >
                <span className="sr-only">Sélecteur de couleur</span>
                <input
                  type="color"
                  value={effective}
                  onChange={(event) => onChange(event.target.value)}
                  className="absolute inset-0 size-full cursor-pointer opacity-0"
                />
              </label>
              <Input
                id="themeColor"
                maxLength={7}
                spellCheck={false}
                placeholder={GROUP_DEFAULT_COLOR.toUpperCase()}
                aria-invalid={error ? true : undefined}
                className="mono w-32 uppercase"
                {...register}
              />
              {value ? (
                <Button type="button" variant="ghost" size="sm" onClick={() => onChange("")}>
                  Rétablir la couleur par défaut
                </Button>
              ) : null}
            </div>
            {error ? <FieldError>{error}</FieldError> : null}
          </Field>

          <div className="flex flex-wrap items-center gap-2" aria-live="polite">
            <Badge variant={readable ? "success-light" : "warning-light"} radius="full" className="tabular-nums">
              <HugeiconsIcon icon={readable ? Tick02Icon : Alert02Icon} />
              {ratio.toFixed(1).replace(".", ",")}:1
            </Badge>
            <span className="text-xs text-muted-foreground">
              {readable
                ? "Texte blanc lisible sur cette couleur (AA)."
                : "Contraste insuffisant pour du texte blanc (AA demande 4,5:1). Choisissez une teinte plus foncée."}
            </span>
          </div>
        </div>

        {/* Illustrative mini-UI: nothing in it is a control. */}
        <div
          aria-hidden
          className="pointer-events-none flex flex-col gap-1.5 rounded-lg border bg-sidebar p-3 select-none"
        >
          <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
            <span>Aperçu</span>
            <span>non interactif</span>
          </div>
          <div className="mb-1 flex items-center gap-2 text-sm font-semibold">
            <span
              className="grid size-7 shrink-0 place-items-center overflow-hidden rounded-md text-[11px] font-semibold text-white"
              style={{ background: effective }}
            >
              {logoPreview ? (
                /* eslint-disable-next-line @next/next/no-img-element -- object URL or Zipline host from env */
                <img src={logoPreview} alt="" className="size-full bg-white object-contain" />
              ) : (
                initials(firmName) || "?"
              )}
            </span>
            <span className="truncate">{firmName}</span>
          </div>
          <span
            className="flex h-7 items-center rounded-md px-2.5 text-xs font-medium"
            style={{ background: `color-mix(in oklch, ${effective} 13%, transparent)`, color: effective }}
          >
            Tableau de bord
          </span>
          <span className="flex h-7 items-center px-2.5 text-xs text-muted-foreground">Employés</span>
          <span
            className="mt-2 flex h-7 items-center justify-center rounded-md text-xs font-medium text-white"
            style={{ background: effective }}
          >
            Bouton principal
          </span>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Les boutons, éléments actifs et le logo suivent cette couleur.
          </p>
        </div>
      </CardContent>
    </Card>
  )
}

