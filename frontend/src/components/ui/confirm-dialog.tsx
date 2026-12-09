"use client";

import { useState, type ReactNode } from "react";
import type { IconName } from "@/design-system/icons";
import { AlertDialog, AlertDialogContent } from "./alert-dialog";
import { Label } from "./label";
import { Textarea } from "./input";

/**
 * Destructive/consequential confirmation. Set `askReason` to offer
 * an optional audited reason (never mandatory). `onConfirm` receives the reason, "" when left blank.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  confirmIcon,
  destructive,
  askReason,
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
  askReason?: boolean;
  loading?: boolean;
  onConfirm: (reason: string) => void;
  children?: ReactNode;
}) {
  const [reason, setReason] = useState("");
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
        onConfirm={() => onConfirm(reason.trim())}
      >
        {children}
        {askReason ? (
          <div className="flex flex-col gap-1">
            <Label htmlFor="confirm-reason">Reason (optional)</Label>
            <Textarea id="confirm-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        ) : null}
      </AlertDialogContent>
    </AlertDialog>
  );
}
