"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { useForm, useWatch } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Delete02Icon,
  InformationCircleIcon,
  PlusSignIcon,
  SquareLock02Icon,
} from "@hugeicons/core-free-icons"

import { SelectField } from "@/components/forms/controls"
import { FormMessage, SubmitButton } from "@/components/forms/form-field"
import { useAction } from "@/components/forms/use-action"
import { useActionForm } from "@/components/forms/use-action-form"
import { Alert, AlertDescription } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import { ROLE_DESCRIPTIONS, roleLabel } from "@/components/shell/role-labels"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { initials } from "@/lib/format"
import {
  FIRM_MANAGED_ROLES,
  addMemberFormSchema,
  type AddMemberFormInput,
  type FirmManagedRole,
} from "@/lib/forms/settings-schemas"
import { useUndoVisible } from "@/lib/undo"
import { cn } from "@/lib/utils"
import { addMember, removeMember } from "@/server/actions/firm-settings"

import type { MemberRow } from "./types"

const ROLE_OPTIONS = FIRM_MANAGED_ROLES.map((role) => ({
  value: role,
  label: roleLabel(role),
}))

/** Categorical, per person, stable across renders. Never a state colour. */
const TINTS = [
  "bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-900",
  "bg-blue-50 text-blue-700 ring-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:ring-blue-900",
  "bg-slate-100 text-slate-700 ring-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-800",
  "bg-fuchsia-50 text-fuchsia-700 ring-fuchsia-200 dark:bg-fuchsia-950/50 dark:text-fuchsia-300 dark:ring-fuchsia-900",
  "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:ring-amber-900",
]
const SELF_TINT = "bg-primary/10 text-primary ring-primary/25"

const userIdOf = (member: MemberRow) => member.userId

function tintFor(member: MemberRow): string {
  if (member.locked === "self") return SELF_TINT
  let hash = 0
  for (const char of member.userId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return TINTS[hash % TINTS.length]!
}

const LOCK_REASON = {
  self: "Votre propre rôle n'est pas modifiable.",
  elevated: "Géré dans l'administration du groupe.",
} as const

/**
 * Role changes are staged and saved with the bar; adding and removing are
 * immediate, each behind its own dialog, because they are not edits of a
 * field but grants of access.
 */
export function MembersTab({
  firmSlug,
  members: stored,
  candidates,
  roles,
  savedRoles,
  onRoleChange,
}: {
  firmSlug: string
  members: MemberRow[]
  candidates: { id: string; label: string }[]
  /** Role with staged changes applied, by user id. */
  roles: Record<string, string>
  /** Role as stored, by user id. */
  savedRoles: Record<string, string>
  onRoleChange: (userId: string, role: FirmManagedRole) => void
}) {
  const [removing, setRemoving] = React.useState<MemberRow | null>(null)
  const [adding, setAdding] = React.useState(false)

  // A removed member leaves the list at once; the removal waits behind the
  // toast's "Annuler".
  const members = useUndoVisible(stored, "member", userIdOf)
  const remove = useAction(removeMember, {
    success: `${removing?.name ?? "Le membre"} a été retiré de l'entreprise.`,
    undo: {
      keys: removing ? [`member:${removing.userId}`] : [],
      hide: true,
      undone: "Retrait annulé.",
    },
    onSuccess: () => setRemoving(null),
  })

  return (
    <section className="flex flex-col gap-4" aria-labelledby="members-title">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h2 id="members-title" className="text-base font-semibold tracking-tight">
            Membres
          </h2>
          <p className="text-sm text-muted-foreground">
            Qui a accès à cette entreprise, et avec quel rôle.
          </p>
        </div>
        <Button
          size="sm"
          className="text-white"
          onClick={() => setAdding(true)}
          disabled={candidates.length === 0}
          title={
            candidates.length === 0
              ? "Tous les utilisateurs du groupe sont déjà membres."
              : undefined
          }
        >
          <HugeiconsIcon icon={PlusSignIcon} data-icon="inline-start" />
          Ajouter un membre
        </Button>
      </div>

      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {members.map((member) => {
          const role = roles[member.userId] ?? member.role
          const changed = role !== savedRoles[member.userId]
          const tint = tintFor(member)

          return (
            <li key={member.userId}>
              <Card className={cn("relative h-full", changed && "ring-2 ring-primary")}>
                {member.locked === null ? (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => setRemoving(member)}
                    aria-label={`Retirer ${member.name} de l'entreprise`}
                    title="Retirer de l'entreprise"
                    className="absolute top-2 right-2 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  >
                    <HugeiconsIcon icon={Delete02Icon} />
                  </Button>
                ) : null}

                <CardContent className="flex h-full flex-col items-center gap-3 pt-4 text-center">
                  <span className={cn("rounded-full p-1 ring-1", tint)}>
                    <Avatar className="size-20 after:hidden">
                      {member.image ? <AvatarImage src={member.image} alt="" /> : null}
                      <AvatarFallback className={cn("text-2xl font-semibold", tint, "ring-0")}>
                        {initials(member.name) || "?"}
                      </AvatarFallback>
                    </Avatar>
                  </span>

                  <div className="flex w-full min-w-0 flex-col gap-0.5">
                    <div className="flex flex-wrap items-center justify-center gap-1.5">
                      <span className="text-sm font-semibold tracking-tight">{member.name}</span>
                      {member.locked === "self" ? (
                        <Badge variant="primary-light" radius="full">
                          Vous
                        </Badge>
                      ) : null}
                    </div>
                    <span className="truncate text-xs text-muted-foreground" title={member.email}>
                      {member.email}
                    </span>
                  </div>

                  <div className="flex min-h-5 flex-wrap justify-center gap-1.5">
                    {changed ? (
                      <Badge variant="primary-light" radius="full">
                        Rôle modifié
                      </Badge>
                    ) : null}
                  </div>

                  <div className="mt-auto flex w-full flex-col gap-1.5">
                    {member.locked === null ? (
                      <Select
                        value={role}
                        onValueChange={(next) => next && onRoleChange(member.userId, next as FirmManagedRole)}
                        items={ROLE_OPTIONS}
                      >
                        <SelectTrigger className="w-full" aria-label={`Rôle de ${member.name}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent alignItemWithTrigger={false}>
                          <SelectGroup>
                            {ROLE_OPTIONS.map((option) => (
                              <SelectItem key={option.value} value={option.value}>
                                {option.label}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    ) : (
                      <>
                        <div
                          className="flex h-8 items-center justify-center gap-2 rounded-lg border bg-muted/50 px-2.5 text-sm text-muted-foreground"
                          title={LOCK_REASON[member.locked]}
                        >
                          <HugeiconsIcon icon={SquareLock02Icon} className="size-3.5" />
                          {roleLabel(member.role)}
                        </div>
                        {/* <p className="text-xs text-muted-foreground">{LOCK_REASON[member.locked]}</p> */}
                      </>
                    )}
                  </div>
                </CardContent>
              </Card>
            </li>
          )
        })}
      </ul>

      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
        <span className="tabular-nums">
          {members.length} membre{members.length > 1 ? "s" : ""}
        </span>
      </div>

      <AlertDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open && !remove.pending) setRemoving(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Retirer {removing?.name} ?</AlertDialogTitle>
            <AlertDialogDescription>
              Accès et affectations retirés ici. Son compte et ses autres
              entreprises sont conservés.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.pending}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={remove.pending}
              onClick={() => removing && remove.run({ firmSlug, userId: removing.userId })}
            >
              {remove.pending ? "Retrait…" : "Retirer de l'entreprise"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AddMemberDialog
        open={adding}
        onOpenChange={setAdding}
        firmSlug={firmSlug}
        candidates={candidates}
      />
    </section>
  )
}

/**
 * Grants access to someone who already has an account in the group. There is
 * no mail transport in this deployment, so no e-mail invitations: accounts are
 * created in the holding console.
 */
function AddMemberDialog({
  open,
  onOpenChange,
  firmSlug,
  candidates,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  firmSlug: string
  candidates: { id: string; label: string }[]
}) {
  const router = useRouter()
  const form = useForm<AddMemberFormInput>({
    resolver: zodResolver(addMemberFormSchema),
    defaultValues: { userId: "", role: "STAFF" },
  })
  const { submit, pending, message, tone, reset } = useActionForm(
    form,
    (values: AddMemberFormInput) => addMember({ firmSlug, ...values }),
    {
      success: "Membre ajouté.",
      onSuccess: () => {
        form.reset({ userId: "", role: "STAFF" })
        onOpenChange(false)
        router.refresh()
      },
    }
  )

  const [userId = "", role = "STAFF"] = useWatch({
    control: form.control,
    name: ["userId", "role"],
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return
        if (!next) reset()
        onOpenChange(next)
      }}
    >
      <DialogContent className="w-[min(460px,calc(100%-2rem))] max-w-none sm:max-w-none">
        <DialogHeader>
          <DialogTitle>Ajouter un membre</DialogTitle>
          <DialogDescription>
            Pour une personne ayant déjà un compte dans le groupe.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <SelectField
            id="userId"
            label="Utilisateur"
            required
            value={userId}
            onChange={(value) => form.setValue("userId", value, { shouldValidate: true })}
            options={candidates.map((candidate) => ({
              value: candidate.id,
              label: candidate.label,
            }))}
            placeholder="Choisir une personne"
            error={form.formState.errors.userId?.message}
          />
          <SelectField
            id="role"
            label="Rôle"
            required
            value={role}
            onChange={(value) =>
              form.setValue("role", (value || "STAFF") as FirmManagedRole, {
                shouldValidate: true,
              })
            }
            options={ROLE_OPTIONS}
            hint={ROLE_DESCRIPTIONS[role as FirmManagedRole]}
            error={form.formState.errors.role?.message}
          />
          {role === "RESPONSABLE" ? (
            <Alert variant="info">
              <HugeiconsIcon icon={InformationCircleIcon} />
              <AlertDescription>
                Un responsable client ne voit que les clients qui lui sont
                affectés. Affectez-les ensuite depuis l&apos;administration.
              </AlertDescription>
            </Alert>
          ) : null}

          {tone === "error" ? <FormMessage tone="error">{message}</FormMessage> : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Annuler
            </Button>
            <SubmitButton pending={pending} pendingLabel="Ajout…">
              Ajouter
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
