"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { useForm, useWatch } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Alert02Icon,
  Camera01Icon,
  Cancel01Icon,
  CloudUploadIcon,
  Delete02Icon,
  File01Icon,
  LockIcon,
  SecurityCheckIcon,
  Tick02Icon,
  UserGroupIcon,
  ViewIcon,
  ViewOffSlashIcon,
} from "@hugeicons/core-free-icons"

import { assetFrom } from "@/components/forms/asset-field"
import { resolveAssets } from "@/components/forms/resolve-asset"
import {
  Field,
  FormMessage,
  SubmitButton,
  fieldProps,
  inputClass,
} from "@/components/forms/form-field"
import { SaveBar } from "@/components/forms/save-bar"
import { useActionForm } from "@/components/forms/use-action-form"
import { Panel } from "@/components/panel"
import { StatusPill } from "@/components/primitives"
import { formatBytes } from "@/hooks/use-file-upload"
import { useLocalAsset } from "@/hooks/use-local-asset"
import { initials } from "@/lib/format"
import {
  PASSWORD_MIN,
  changeOwnPasswordSchema,
  updateProfileSchema,
  type ChangeOwnPasswordInput,
  type UpdateProfileInput,
} from "@/lib/forms/profile-schema"
import { cn } from "@/lib/utils"
import { changeOwnPassword, updateProfile } from "@/server/actions/profile"

const MB = 1024 * 1024
const AVATAR_TYPES = ["image/jpeg", "image/png", "image/webp"]
const AVATAR_MAX = 5 * MB
const SIGNATURE_TYPES = AVATAR_TYPES
const SIGNATURE_MAX = 2 * MB

/* -------------------------------------------------------------------------- */
/*  Local image picking                                                       */
/* -------------------------------------------------------------------------- */

/**
 * A file chosen here stays local until the profile is saved: the preview is an
 * object URL, and `resolveAssets` uploads on submit. Validation happens on
 * pick so the error names the actual problem (format or weight) rather than a
 * generic refusal.
 */
function useImagePick({
  types,
  maxSize,
  formatError,
  onPick,
}: {
  types: string[]
  maxSize: number
  formatError: string
  onPick: (file: File) => void
}) {
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [isDragging, setDragging] = React.useState(false)

  function accept(file: File | undefined) {
    if (!file) return
    if (!types.includes(file.type)) return setError(formatError)
    if (file.size > maxSize) {
      return setError(
        `Fichier trop lourd (${(file.size / MB).toFixed(1).replace(".", ",")} Mo). Maximum ${formatBytes(maxSize, 0)}.`
      )
    }
    setError(null)
    onPick(file)
  }

  const inputProps = {
    ref: inputRef,
    type: "file" as const,
    accept: types.join(","),
    className: "sr-only",
    tabIndex: -1,
    "aria-hidden": true,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
      accept(event.target.files?.[0])
      // Picking the same file twice in a row must still fire `change`.
      event.target.value = ""
    },
  }

  const dropProps = {
    onDragEnter: (event: React.DragEvent) => {
      event.preventDefault()
      setDragging(true)
    },
    onDragOver: (event: React.DragEvent) => {
      event.preventDefault()
      setDragging(true)
    },
    onDragLeave: (event: React.DragEvent) => {
      event.preventDefault()
      setDragging(false)
    },
    onDrop: (event: React.DragEvent) => {
      event.preventDefault()
      setDragging(false)
      accept(event.dataTransfer.files?.[0])
    },
  }

  return {
    open: () => inputRef.current?.click(),
    inputProps,
    dropProps,
    isDragging,
    error,
    clearError: () => setError(null),
  }
}

function InlineError({ id, children }: { id?: string; children: React.ReactNode }) {
  if (!children) return null
  return (
    <p id={id} role="alert" className="flex items-center gap-1.5 text-[11.5px] text-alert">
      <HugeiconsIcon icon={Alert02Icon} size={13} strokeWidth={1.8} />
      {children}
    </p>
  )
}

const ghostButton =
  "inline-flex h-7 items-center justify-center gap-1.5 rounded-[7px] px-2.5 text-[12.5px] font-medium text-ink-2 transition-colors hover:bg-sunken hover:text-ink disabled:opacity-50"
const dangerGhostButton =
  "inline-flex h-7 items-center justify-center gap-1.5 rounded-[7px] px-2.5 text-[12.5px] font-medium text-alert transition-colors hover:bg-alert-tint disabled:opacity-50"

/* -------------------------------------------------------------------------- */
/*  Identity + signature, one save model                                      */
/* -------------------------------------------------------------------------- */

type Saved = { name: string; image: string | null; signatureUrl: string | null }

/**
 * The editable half of the profile: photo, name and signature.
 *
 * All three are saved together by one sticky bar that appears as soon as any
 * of them differs from what is stored — so there is never a question of which
 * button saves what. The right-hand column (access, password) is passed in as
 * `children`: it has its own, separate commit.
 */
export function ProfileEditor({
  defaultName,
  email,
  emailVerified,
  image,
  signatureUrl,
  createdAt,
  roleLabel,
  children,
}: {
  defaultName: string
  email: string
  emailVerified: boolean
  image: string | null
  signatureUrl: string | null
  /** Already formatted for display. */
  createdAt: string
  /** The role in the current firm, as printed under a signature. */
  roleLabel: string
  children: React.ReactNode
}) {
  const router = useRouter()
  const [saved, setSaved] = React.useState<Saved>({
    name: defaultName,
    image,
    signatureUrl,
  })
  const committing = React.useRef<Saved | null>(null)

  const form = useForm<UpdateProfileInput>({
    resolver: zodResolver(updateProfileSchema),
    defaultValues: { name: defaultName },
  })

  const avatarAsset = useLocalAsset(image)
  const signatureAsset = useLocalAsset(signatureUrl)
  const avatar = avatarAsset.value
  const signature = signatureAsset.value

  const avatarPick = useImagePick({
    types: AVATAR_TYPES,
    maxSize: AVATAR_MAX,
    formatError: "Format non pris en charge. Utilisez JPEG, PNG ou WebP.",
    onPick: avatarAsset.pick,
  })
  const signaturePick = useImagePick({
    types: SIGNATURE_TYPES,
    maxSize: SIGNATURE_MAX,
    formatError: "Format non pris en charge. Utilisez JPEG, PNG ou WebP.",
    onPick: signatureAsset.pick,
  })

  const avatarPreview = avatarAsset.preview
  const signaturePreview = signatureAsset.preview

  const action = useActionForm(
    form,
    async (values: UpdateProfileInput) => {
      const images = await resolveAssets({
        image: { value: avatar, kind: "own-avatar" },
        signatureUrl: { value: signature, kind: "own-signature" },
      })
      if (!images.ok) return { ok: false as const, message: images.message }

      committing.current = {
        name: values.name.trim(),
        image: images.urls.image,
        signatureUrl: images.urls.signatureUrl,
      }

      return updateProfile({
        ...values,
        image: images.urls.image ?? "",
        signatureUrl: images.urls.signatureUrl ?? "",
      })
    },
    {
      success: "Profil enregistré.",
      onSuccess: () => {
        const next = committing.current
        if (next) {
          setSaved(next)
          form.reset({ name: next.name })
          avatarAsset.set(assetFrom(next.image))
          signatureAsset.set(assetFrom(next.signatureUrl))
        }
        router.refresh()
      },
    }
  )

  const name = useWatch({ control: form.control, name: "name" }) ?? ""
  const changes =
    Number(name.trim() !== saved.name) +
    Number(Boolean(avatar.file) || avatar.url !== saved.image) +
    Number(Boolean(signature.file) || signature.url !== saved.signatureUrl)
  const dirty = changes > 0

  function cancel() {
    form.reset({ name: saved.name })
    avatarAsset.set(assetFrom(saved.image))
    signatureAsset.set(assetFrom(saved.signatureUrl))
    avatarPick.clearError()
    signaturePick.clearError()
    action.reset()
  }

  const nameError = form.formState.errors.name?.message
  const displayName = name.trim() || saved.name || "—"
  const signatureFileName = signature.file
    ? `${signature.file.name} · ${formatBytes(signature.file.size)}`
    : "Signature enregistrée"

  return (
    <>
      <div className="grid items-start gap-3.5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <form
          id="profile-form"
          onSubmit={action.submit}
          noValidate
          className="flex min-w-0 flex-col gap-3.5"
        >
          {/* ── Identity ─────────────────────────────────────────── */}
          <Panel
            title="Vos informations"
            description="Photo et nom affichés dans l'application."
            tools={
              <StatusPill tone="muted">
                <HugeiconsIcon icon={UserGroupIcon} size={13} strokeWidth={1.8} />
                Visible par votre groupe
              </StatusPill>
            }
            footer={{
              summary: "JPEG, PNG ou WebP · 5 Mo maximum",
              action: <span className="text-ink-3">Compte créé le {createdAt}</span>,
            }}
          >
            <div className="flex flex-col gap-5 pt-1 sm:flex-row sm:items-start">
              <div className="flex shrink-0 items-center gap-3 sm:w-28 sm:flex-col sm:gap-2">
                <input {...avatarPick.inputProps} />
                <button
                  type="button"
                  onClick={avatarPick.open}
                  {...avatarPick.dropProps}
                  aria-label="Changer la photo de profil"
                  aria-describedby={avatarPick.error ? "avatar-error" : undefined}
                  className={cn(
                    "group relative grid size-24 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-full border border-line bg-brand-tint text-[28px] font-semibold text-brand",
                    avatarPick.isDragging && "ring-2 ring-brand ring-offset-2"
                  )}
                >
                  {avatarPreview ? (
                    /* eslint-disable-next-line @next/next/no-img-element -- object URL or Zipline host from env */
                    <img
                      src={avatarPreview}
                      alt=""
                      className="absolute inset-0 size-full object-cover"
                    />
                  ) : (
                    <span aria-hidden>{initials(displayName) || "?"}</span>
                  )}
                  <span
                    aria-hidden
                    className="absolute inset-0 grid place-items-center bg-ink/55 text-paper opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
                  >
                    <HugeiconsIcon icon={Camera01Icon} size={20} strokeWidth={1.8} />
                  </span>
                </button>

                <div className="flex gap-0.5 sm:flex-col sm:items-center">
                  <button type="button" onClick={avatarPick.open} className={ghostButton}>
                    Changer
                  </button>
                  {avatarPreview ? (
                    <button
                      type="button"
                      onClick={() => {
                        avatarAsset.set({ url: null, file: null })
                        avatarPick.clearError()
                      }}
                      className={dangerGhostButton}
                    >
                      Supprimer
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="flex min-w-0 flex-1 flex-col gap-4">
                <Field
                  label="Nom complet"
                  htmlFor="name"
                  required
                  error={nameError}
                  className="max-w-[420px]"
                >
                  <input
                    {...fieldProps("name", nameError)}
                    {...form.register("name")}
                    className={inputClass}
                    autoComplete="name"
                    required
                  />
                </Field>

                <div className="max-w-[420px] space-y-1.5">
                  <label htmlFor="email" className="block text-[12.5px] text-ink-2">
                    Adresse e-mail
                  </label>
                  <div className="relative">
                    <input
                      id="email"
                      value={email}
                      readOnly
                      aria-describedby="email-hint"
                      className={cn(inputClass, "cursor-default bg-sub pr-9 text-ink-2")}
                    />
                    <HugeiconsIcon
                      icon={LockIcon}
                      size={15}
                      strokeWidth={1.8}
                      className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-ink-3"
                    />
                  </div>
                  <p
                    id="email-hint"
                    className="flex flex-wrap items-center gap-2 text-[11.5px] text-ink-3"
                  >
                    {emailVerified ? (
                      <StatusPill tone="ok">
                        <HugeiconsIcon icon={Tick02Icon} size={12} strokeWidth={2.2} />
                        Vérifiée
                      </StatusPill>
                    ) : (
                      <StatusPill tone="muted">Non vérifiée</StatusPill>
                    )}
                    Non modifiable ici — contactez un administrateur.
                  </p>
                </div>

                <InlineError id="avatar-error">{avatarPick.error}</InlineError>
              </div>
            </div>
          </Panel>

          {/* ── Signature ────────────────────────────────────────── */}
          <Panel
            title="Signature"
            description="Apposée automatiquement sur les bons de décaissement que vous approuvez."
          >
            <div className="grid gap-4 pt-1 md:grid-cols-2">
              <div className="min-w-0">
                <input {...signaturePick.inputProps} />
                {signaturePreview ? (
                  <>
                    {/* Checkerboard over white: transparency stays visible,
                        and white is what the signature will print on. */}
                    <div
                      className="flex min-h-36 items-center justify-center rounded-[9px] border border-line p-3"
                      style={CHECKERBOARD}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element -- object URL or Zipline host from env */}
                      <img
                        src={signaturePreview}
                        alt="Aperçu de votre signature"
                        className="max-h-28 max-w-full object-contain"
                      />
                    </div>
                    <div className="mt-2 flex items-center gap-2 text-[12px] text-ink-3">
                      <HugeiconsIcon icon={File01Icon} size={14} strokeWidth={1.8} />
                      <span className="min-w-0 flex-1 truncate">{signatureFileName}</span>
                      <button
                        type="button"
                        onClick={signaturePick.open}
                        className={ghostButton}
                      >
                        Remplacer
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          signatureAsset.set({ url: null, file: null })
                          signaturePick.clearError()
                        }}
                        aria-label="Supprimer la signature"
                        className={cn(dangerGhostButton, "w-7 px-0")}
                      >
                        <HugeiconsIcon icon={Delete02Icon} size={14} strokeWidth={1.8} />
                      </button>
                    </div>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={signaturePick.open}
                    {...signaturePick.dropProps}
                    aria-describedby="signature-hint"
                    className={cn(
                      "flex min-h-36 w-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[9px] border-[1.5px] border-dashed border-line-2 bg-sub p-4 text-center transition-colors",
                      "hover:border-brand hover:bg-brand-wash focus-visible:border-brand",
                      signaturePick.isDragging && "border-brand bg-brand-wash"
                    )}
                  >
                    <HugeiconsIcon
                      icon={CloudUploadIcon}
                      size={22}
                      strokeWidth={1.7}
                      className="text-brand"
                    />
                    <span className="text-[13px] font-medium">
                      Glissez votre signature ici
                    </span>
                    <span className="text-[12px] text-ink-3">
                      ou{" "}
                      <span className="font-medium text-brand underline underline-offset-2">
                        parcourez vos fichiers
                      </span>
                    </span>
                  </button>
                )}
                <p id="signature-hint" className="mt-2 text-[11.5px] text-ink-3">
                  JPEG, PNG ou WebP · 2 Mo maximum · idéalement 600 × 200 px. Un fond transparent donne le meilleur rendu.
                </p>
                <div className="mt-1.5">
                  <InlineError>{signaturePick.error}</InlineError>
                </div>
              </div>

              <VoucherPreview
                signature={signaturePreview}
                caption={`${displayName} · ${roleLabel}`}
              />
            </div>
          </Panel>

          {action.tone === "error" ? (
            <FormMessage tone="error">{action.message}</FormMessage>
          ) : null}
        </form>

        <div className="flex min-w-0 flex-col gap-3.5">{children}</div>
      </div>

      <SaveBar
        changes={changes}
        visible={dirty || action.pending}
        pending={action.pending}
        onCancel={cancel}
        formId="profile-form"
      />
    </>
  )
}

const CHECKERBOARD: React.CSSProperties = {
  backgroundColor: "#fff",
  backgroundImage:
    "linear-gradient(45deg,#ecebe6 25%,transparent 25%),linear-gradient(-45deg,#ecebe6 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#ecebe6 75%),linear-gradient(-45deg,transparent 75%,#ecebe6 75%)",
  backgroundSize: "14px 14px",
  backgroundPosition: "0 0,0 7px,7px -7px,-7px 0",
}

/** A schematic bon de décaissement, showing where the signature lands. */
function VoucherPreview({
  signature,
  caption,
}: {
  signature: string | null
  caption: string
}) {
  return (
    <div
      role="img"
      aria-label="Aperçu d'un bon de décaissement signé"
      className="flex min-h-36 flex-col gap-2.5 rounded-[9px] border border-line bg-white p-3.5 text-neutral-900"
    >
      <span className="text-[10.5px] font-medium tracking-[0.07em] text-neutral-500 uppercase">
        Bon de décaissement · aperçu
      </span>
      <span className="h-1.5 rounded-full bg-neutral-200/70" />
      <span className="h-1.5 w-3/5 rounded-full bg-neutral-200/70" />
      <div className="mt-auto flex w-full max-w-[230px] flex-col gap-1">
        <div className="flex h-11 items-end border-b border-neutral-300">
          {signature ? (
            /* eslint-disable-next-line @next/next/no-img-element -- object URL or Zipline host from env */
            <img src={signature} alt="" className="max-h-[42px] max-w-full object-contain" />
          ) : (
            <span className="truncate pb-1 text-[11px] text-neutral-400 italic">
              Votre signature apparaîtra ici
            </span>
          )}
        </div>
        <span className="truncate text-[11px] text-neutral-500">{caption}</span>
      </div>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/*  Password                                                                  */
/* -------------------------------------------------------------------------- */

function PasswordInput(props: React.ComponentProps<"input"> & { name: string }) {
  const [shown, setShown] = React.useState(false)
  return (
    <div className="relative">
      <input
        {...props}
        type={shown ? "text" : "password"}
        className={cn(inputClass, "pr-10")}
      />
      <button
        type="button"
        onClick={() => setShown((value) => !value)}
        aria-label={shown ? "Masquer le mot de passe" : "Afficher le mot de passe"}
        aria-pressed={shown}
        className="absolute top-0.5 right-0.5 grid size-8 place-items-center rounded-md text-ink-3 transition-colors hover:bg-sunken hover:text-ink"
      >
        <HugeiconsIcon
          icon={shown ? ViewOffSlashIcon : ViewIcon}
          size={16}
          strokeWidth={1.8}
        />
      </button>
    </div>
  )
}

const STRENGTH = [
  { label: "Trop faible", bar: "bg-alert" },
  { label: "Faible", bar: "bg-alert" },
  { label: "Correct", bar: "bg-ok/60" },
  { label: "Solide", bar: "bg-ok" },
] as const

/**
 * Only the length rule is enforced — it is the one the shared schema (and so
 * the server) applies. The capital and the digit are shown as advice and feed
 * the strength meter; listing them as requirements the server does not check
 * would be a promise the policy does not keep.
 */
export function ChangePasswordForm() {
  const form = useForm<ChangeOwnPasswordInput>({
    resolver: zodResolver(changeOwnPasswordSchema),
    defaultValues: { currentPassword: "", newPassword: "", confirmPassword: "" },
  })

  const { submit, pending, message, tone } = useActionForm(
    form,
    changeOwnPassword,
    {
      success: "Mot de passe modifié.",
      onSuccess: () => form.reset(),
    }
  )

  const [current = "", next = "", confirm = ""] = useWatch({
    control: form.control,
    name: ["currentPassword", "newPassword", "confirmPassword"],
  })

  const rules = {
    len: next.length >= PASSWORD_MIN,
    upper: /[A-Z]/.test(next),
    digit: /\d/.test(next),
  }
  const score = next
    ? Number(rules.len) +
      Number(rules.upper) +
      Number(rules.digit) +
      Number(next.length >= 12 || /[^A-Za-z0-9]/.test(next))
    : 0
  const strength = score ? STRENGTH[score - 1] : null
  const matches = confirm.length > 0 && confirm === next
  const valid = Boolean(current) && rules.len && matches && next !== current

  const errors = form.formState.errors

  return (
    <form onSubmit={submit} noValidate className="space-y-4 pt-1">
      <div className="flex gap-2.5 rounded-[7px] border border-line bg-sub px-3 py-2.5 text-[12px] text-ink-2">
        <HugeiconsIcon
          icon={SecurityCheckIcon}
          size={15}
          strokeWidth={1.8}
          className="mt-px shrink-0 text-ink-3"
        />
        Votre mot de passe actuel est demandé pour confirmer votre identité.
      </div>

      <Field
        label="Mot de passe actuel"
        htmlFor="currentPassword"
        required
        error={errors.currentPassword?.message}
      >
        <PasswordInput
          autoComplete="current-password"
          {...fieldProps("currentPassword", errors.currentPassword?.message)}
          {...form.register("currentPassword")}
        />
      </Field>

      <Field
        label="Nouveau mot de passe"
        htmlFor="newPassword"
        required
        error={errors.newPassword?.message}
      >
        <PasswordInput
          autoComplete="new-password"
          {...fieldProps("newPassword", errors.newPassword?.message)}
          aria-describedby={
            errors.newPassword?.message ? "newPassword-error" : "password-rules"
          }
          {...form.register("newPassword")}
        />
        <div aria-hidden className="grid grid-cols-4 gap-1 pt-1">
          {[0, 1, 2, 3].map((index) => (
            <span
              key={index}
              className={cn(
                "h-1 rounded-full bg-sunken transition-colors motion-reduce:transition-none",
                strength && index < score && strength.bar
              )}
            />
          ))}
        </div>
        <p className="text-[11.5px] text-ink-3" aria-live="polite">
          {strength ? `Force : ${strength.label}` : "Force du mot de passe"}
        </p>
        <ul id="password-rules" className="space-y-1 pt-0.5">
          <Rule ok={rules.len}>Au moins {PASSWORD_MIN} caractères</Rule>
          <Rule ok={rules.upper} optional>
            Une majuscule
          </Rule>
          <Rule ok={rules.digit} optional>
            Un chiffre
          </Rule>
        </ul>
      </Field>

      <Field
        label="Confirmer le nouveau mot de passe"
        htmlFor="confirmPassword"
        required
        error={errors.confirmPassword?.message}
      >
        <PasswordInput
          autoComplete="new-password"
          {...fieldProps("confirmPassword", errors.confirmPassword?.message)}
          {...form.register("confirmPassword")}
        />
        {confirm && !errors.confirmPassword ? (
          <p
            role="status"
            className={cn(
              "flex items-center gap-1.5 text-[11.5px]",
              matches ? "text-ok" : "text-alert"
            )}
          >
            <HugeiconsIcon
              icon={matches ? Tick02Icon : Cancel01Icon}
              size={13}
              strokeWidth={2}
            />
            {matches
              ? "Les mots de passe correspondent"
              : "Les mots de passe ne correspondent pas"}
          </p>
        ) : null}
      </Field>

      {tone === "error" ? <FormMessage tone="error">{message}</FormMessage> : null}

      <div className="flex justify-end">
        {/* Secondary until actionable: this is not the page's primary action. */}
        <SubmitButton
          pending={pending}
          pendingLabel="Modification…"
          disabled={!valid}
          className={cn(
            !valid && !pending && "border border-line bg-surface text-ink"
          )}
        >
          Modifier le mot de passe
        </SubmitButton>
      </div>
    </form>
  )
}

function Rule({
  ok,
  optional,
  children,
}: {
  ok: boolean
  optional?: boolean
  children: React.ReactNode
}) {
  return (
    <li
      className={cn(
        "flex items-center gap-2 text-[11.5px]",
        ok ? "text-ink" : "text-ink-3"
      )}
    >
      <span
        aria-hidden
        className={cn(
          "grid size-3.5 shrink-0 place-items-center rounded-full border-[1.5px]",
          ok ? "border-ok bg-ok text-white" : "border-line-2"
        )}
      >
        {ok ? <HugeiconsIcon icon={Tick02Icon} size={9} strokeWidth={3} /> : null}
      </span>
      {children}
      {optional ? <span className="text-ink-3">(recommandé)</span> : null}
      <span className="sr-only">{ok ? " — respecté" : " — non respecté"}</span>
    </li>
  )
}
