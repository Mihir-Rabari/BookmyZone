import { Label as RLabel } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export function Label({ className, ...props }: ComponentProps<typeof RLabel.Root>) {
  return <RLabel.Root className={cn("text-sm font-medium text-foreground", className)} {...props} />;
}
