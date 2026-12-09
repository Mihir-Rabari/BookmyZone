"use client";

import { useState, type ReactNode } from "react";
import type { IconName } from "@/design-system/icons";
import { AlertDialog, AlertDialogContent } from "./alert-dialog";
import { Label } from "./label";
import { Textarea } from "./input";

/**
 * Destructive/consequential confirmation. Set `requireReason` where policy demands
 * an audited reason. `onConfirm` receives the reason.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  confirmIcon,
  destructive,
  requireReason,
  loading,
  onConfirm,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  confirmIcon?: IconName;
  destructive?: boolean;
  requireReason?: boolean;
  loading?: boolean;
  onConfirm: (reason: string) => void;
  children?: ReactNode;
}) {
  const [reason, setReason] = useState("");
  const missing = requireReason && reason.trim().length < 3;
  return (
    <AlertDialog
      open={open}
      onOpenChange={(o) => {
        if (!o) setReason("");
        onOpenChange(o);
      }}
    >
      <AlertDialogContent
        title={title}
        description={description}
        confirmLabel={confirmLabel}
        confirmIcon={confirmIcon}
        confirmVariant={destructive ? "destructive" : "primary"}
        confirmLoading={loading}
        confirmDisabled={missing}
        onConfirm={() => onConfirm(reason.trim())}
      >
        {children}
        {requireReason ? (
          <div className="flex flex-col gap-1">
            <Label htmlFor="confirm-reason">Reason (recorded in the audit log)</Label>
            <Textarea id="confirm-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        ) : null}
      </AlertDialogContent>
    </AlertDialog>
  );
}
