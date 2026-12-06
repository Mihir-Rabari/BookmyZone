"use client";

import { cva, type VariantProps } from "class-variance-authority";
import { Dialog as RDialog } from "radix-ui";
import { useRef, type ComponentProps, type ReactNode } from "react";
import { Icon } from "@/design-system/icons";
import { cn } from "@/lib/utils";

export const Dialog = RDialog.Root;
export const DialogTrigger = RDialog.Trigger;
export const DialogClose = RDialog.Close;

const contentVariants = cva(
  "fixed z-50 flex flex-col gap-4 border bg-surface p-6 text-foreground shadow-[var(--cmp-dialog-shadow)] focus:outline-none",
  {
    variants: {
      side: {
        center:
          "bmz-dialog-center left-1/2 top-1/2 max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[var(--cmp-dialog-radius)]",
        right: "bmz-dialog-right inset-y-0 right-0 h-full w-full max-w-md overflow-y-auto border-y-0 border-r-0",
        left: "bmz-dialog-left inset-y-0 left-0 h-full w-72 max-w-[85vw] overflow-y-auto border-y-0 border-l-0 p-0",
      },
    },
    defaultVariants: { side: "center" },
  },
);

export interface DialogContentProps
  extends Omit<ComponentProps<typeof RDialog.Content>, "title">,
    VariantProps<typeof contentVariants> {
  title: string;
  description?: string;
  hideTitle?: boolean;
  children?: ReactNode;
}

/** Dialog (side=center) and Sheet (side=right/left). Title is required for a11y. */
export function DialogContent({
  className,
  side,
  title,
  description,
  hideTitle,
  children,
  onCloseAutoFocus,
  onOpenAutoFocus,
  ...props
}: DialogContentProps) {
  // Dialogs here are usually controlled by state, with no Radix Trigger, so Radix has nowhere to
  // return focus. Remember the opener just before focus moves into the dialog.
  const opener = useRef<Element | null>(null);
  return (
    <RDialog.Portal>
      <RDialog.Overlay className="bmz-overlay fixed inset-0 z-50 bg-overlay/60" />
      <RDialog.Content
        className={cn(contentVariants({ side }), className)}
        {...(description ? {} : { "aria-describedby": undefined })}
        onOpenAutoFocus={(event) => {
          opener.current = document.activeElement;
          onOpenAutoFocus?.(event);
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event);
          const el = opener.current;
          if (!event.defaultPrevented && el instanceof HTMLElement && el !== document.body && el.isConnected) {
            event.preventDefault();
            el.focus();
          }
        }}
        {...props}
      >
        <div className={cn("flex flex-col gap-1", hideTitle && "sr-only", side === "left" && "sr-only")}>
          <RDialog.Title className="text-lg font-semibold">{title}</RDialog.Title>
          {description ? (
            <RDialog.Description className="text-sm text-foreground-muted">
              {description}
            </RDialog.Description>
          ) : null}
        </div>
        {children}
        {side !== "left" ? (
          <RDialog.Close
            aria-label="Close"
            className="absolute right-3 top-3 rounded-sm p-1 text-foreground-muted hover:rotate-90 hover:text-foreground"
          >
            <Icon name="close" />
          </RDialog.Close>
        ) : null}
      </RDialog.Content>
    </RDialog.Portal>
  );
}

/** Sheet is a Dialog anchored to a side. */
export const Sheet = RDialog.Root;
export const SheetTrigger = RDialog.Trigger;
export function SheetContent(props: Omit<DialogContentProps, "side"> & { side?: "right" | "left" }) {
  return <DialogContent side="right" {...props} />;
}

export function DialogFooter({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", className)} {...props} />;
}
