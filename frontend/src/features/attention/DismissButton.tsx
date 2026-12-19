"use client";

import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { ActionError } from "@/features/bookings/action-error";
import type { AttentionCase } from "@/lib/api/schemas";
import { useVenueMutation } from "@/lib/query/hooks";

/** One tap closes an overrun alert. The booking and session are untouched; the dismissal is audited. */
export function DismissButton({ item, size = "sm" }: { item: AttentionCase; size?: "sm" | "md" | "lg" }) {
  const { toast } = useToast();
  const dismiss = useVenueMutation({
    intent: "attention.dismiss",
    mutationFn: (c, v: { id: string; version: number }) =>
      c.api.attention.resolve(c.venueId, v.id, { action: "dismiss" }, { idempotencyKey: c.idempotencyKey, expectedVersion: v.version }),
  });
  return (
    <span className="inline-flex flex-col gap-1">
      <Button
        icon="close"
        size={size}
        variant="secondary"
        loading={dismiss.isPending}
        onClick={() => dismiss.mutate({ id: item.id, version: item.version }, { onSuccess: () => toast({ title: "Alert dismissed", tone: "success" }) })}
      >
        Dismiss
      </Button>
      <ActionError error={dismiss.error} />
    </span>
  );
}
