"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input, Textarea } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { ActionError } from "@/features/bookings/action-error";
import { confirmPaymentInputSchema, type ConfirmPaymentInput } from "@/lib/api/schemas";
import { useMembership, useMembershipActions } from "./hooks";

/** Admin confirms the UPI payment of a membership term. The UTR is mandatory, the note is optional. A UTR used before is refused (409 DUPLICATE_UTR). */
export function ConfirmMembershipUpiDialog({ membershipId, open, onOpenChange, onDone }: { membershipId: string; open: boolean; onOpenChange: (o: boolean) => void; onDone?: () => void }) {
  const { toast } = useToast();
  const q = useMembership(membershipId);
  const { confirmUpi } = useMembershipActions();
  const m = q.data;
  const form = useForm<ConfirmPaymentInput>({ resolver: zodResolver(confirmPaymentInputSchema), defaultValues: { utr: "", note: "" } });
  const { errors } = form.formState;

  const submit = form.handleSubmit((v) => {
    if (!m) return;
    confirmUpi.mutate(
      { id: m.id, ...(v.utr ? { utr: v.utr } : {}), notes: v.note?.trim() || undefined },
      {
        onSuccess: () => {
          toast({ title: "Membership payment confirmed", description: m.planName, tone: "success" });
          onOpenChange(false);
          onDone?.();
        },
      },
    );
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Confirm membership payment" description={m ? `Confirm the UPI payment for ${m.planName}. Check the bank app, then enter the UTR. The membership cannot be used until it is confirmed.` : "Loading the membership"}>
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <FormField label="UTR number (optional)" error={errors.utr?.message} help="6 to 30 letters or digits, as shown in the bank statement.">
            <Input autoFocus autoComplete="off" spellCheck={false} {...form.register("utr")} />
          </FormField>
          <FormField label="Note (optional)" error={errors.note?.message}>
            <Textarea rows={2} {...form.register("note")} />
          </FormField>
          <ActionError error={confirmUpi.error ?? q.error} />
          <DialogFooter>
            <Button icon="close" variant="secondary" onClick={() => onOpenChange(false)}>Close</Button>
            <Button icon="confirm" type="submit" loading={confirmUpi.isPending} disabled={!m}>Confirm payment</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
