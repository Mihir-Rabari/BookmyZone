import { cva, type VariantProps } from "class-variance-authority";
import { forwardRef, type ButtonHTMLAttributes } from "react";
import { Icon } from "@/design-system/icons";
import { cn } from "@/lib/utils";

/** Central Button variants. Every button in the app derives from this definition. */
export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[var(--cmp-button-radius)] font-[var(--cmp-button-weight)] transition-colors duration-[var(--p-motion-duration-fast)] disabled:pointer-events-none disabled:opacity-50 aria-busy:cursor-progress",
  {
    variants: {
      variant: {
        primary: "bg-primary text-primary-foreground hover:bg-primary-hover",
        secondary: "border bg-surface text-foreground hover:bg-surface-muted",
        ghost: "text-foreground hover:bg-surface-muted",
        destructive: "bg-danger text-danger-foreground hover:opacity-90",
        link: "text-primary-text underline-offset-4 hover:underline",
      },
      size: {
        sm: "h-[var(--cmp-button-height-sm)] px-3 text-xs",
        md: "h-[var(--cmp-button-height-md)] px-4 text-sm",
        lg: "h-[var(--cmp-button-height-lg)] px-5 text-base",
        icon: "h-[var(--cmp-button-height-md)] w-[var(--cmp-button-height-md)]",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  /** Shows a spinner, sets aria-busy and blocks clicks (duplicate-submit prevention). */
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant, size, loading, disabled, children, type = "button", onClick, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={disabled}
      aria-busy={loading || undefined}
      aria-disabled={loading || undefined}
      onClick={loading ? (e) => e.preventDefault() : onClick}
      {...props}
    >
      {loading ? <Icon name="spinner" /> : null}
      {children}
    </button>
  );
});
