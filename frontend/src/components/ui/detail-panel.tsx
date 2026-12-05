"use client";

import type { ReactNode } from "react";
import { Sheet, SheetContent } from "./dialog";

/**
 * Side sheet for entity details. Control `open` from a URL param
 * (e.g. ?detail=<id>) so panels are deep-linkable and survive back navigation.
 */
export function DetailPanel({
  open,
  onOpenChange,
  title,
  description,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent title={title} description={description} className="max-w-xl">
        {children}
      </SheetContent>
    </Sheet>
  );
}
