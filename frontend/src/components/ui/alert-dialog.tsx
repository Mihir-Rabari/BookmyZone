"use client";

import { AlertDialog as RAlert } from "radix-ui";
import type { ReactNode } from "react";
import type { IconName } from "@/design-system/icons";
import { Button, type ButtonProps } from "./button";

export const AlertDialog = RAlert.Root;
export const AlertDialogTrigger = RAlert.Trigger;

export interface AlertDialogContentProps {
  title: string;
  description: string;
  children?: ReactNode;
  cancelLabel?: string;
  confirmLabel: string;
  confirmVariant?: ButtonProps["variant"];
  /** Icon on the confirm button; defaults to a check (or a warning for destructive). */
  confirmIcon?: IconName;
  confirmLoading?: boolean;
  confirmDisabled?: boolean;
  onConfirm: () => void;
}

/** Interrupting confirmation. Focus lands on Cancel; Escape cancels. */
export function AlertDialogContent({
  title,
  description,
  children,
  cancelLabel = "Cancel",
  confirmLabel,
  confirmVariant = "primary",
  confirmIcon,
  confirmLoading,
  confirmDisabled,
  onConfirm,
}: AlertDialogContentProps) {
  return (
    <RAlert.Portal>
      <RAlert.Overlay className="bmz-overlay fixed inset-0 z-50 bg-overlay/60" />
      <RAlert.Content className="bmz-dialog-center fixed left-1/2 top-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-[var(--cmp-dialog-radius)] border bg-surface p-6 shadow-[var(--cmp-dialog-shadow)]">
        <div className="flex flex-col gap-1">
          <RAlert.Title className="text-lg font-semibold">{title}</RAlert.Title>
          <RAlert.Description className="text-sm text-foreground-muted">
            {description}
          </RAlert.Description>
        </div>
        {children}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <RAlert.Cancel asChild>
            <Button icon="close" variant="secondary">{cancelLabel}</Button>
          </RAlert.Cancel>
          <Button
            icon={confirmIcon ?? (confirmVariant === "destructive" ? "warning" : "confirm")}
            variant={confirmVariant}
            loading={confirmLoading}
            disabled={confirmDisabled}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </RAlert.Content>
    </RAlert.Portal>
  );
}
