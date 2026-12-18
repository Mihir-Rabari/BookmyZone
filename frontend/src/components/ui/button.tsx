import { cva, type VariantProps } from "class-variance-authority";
import { forwardRef, type ButtonHTMLAttributes } from "react";
import { Icon, type IconName } from "@/design-system/icons";
import { cn } from "@/lib/utils";

/** Central Button variants. Every button in the app derives from this definition. */
export const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[var(--cmp-button-radius)] font-[var(--cmp-button-weight)] leading-none disabled:pointer-events-none disabled:opacity-50 disabled:shadow-none aria-busy:cursor-progress aria-busy:opacity-80",
  {
    variants: {
      variant: {
        primary: "bmz-btn-primary bg-primary text-primary-foreground hover:bg-primary-hover",
        secondary: "border border-border-strong/60 bg-surface-muted/60 text-foreground hover:border-border-strong hover:bg-surface-muted",
        ghost: "text-foreground-muted hover:bg-surface-muted hover:text-foreground",
        destructive: "bg-danger text-danger-foreground hover:brightness-110",
        link: "text-primary-text underline-offset-4 hover:underline",
      },
      size: {
        sm: "h-[var(--cmp-button-height-sm)] px-3 text-xs [&>svg]:size-3.5",
        md: "h-[var(--cmp-button-height-md)] px-4 text-sm [&>svg]:size-4",
        lg: "h-[var(--cmp-button-height-lg)] px-5 text-base [&>svg]:size-[18px]",
        icon: "h-[var(--cmp-button-height-md)] w-[var(--cmp-button-height-md)] [&>svg]:size-4",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

type NativeButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label">;
type Variants = VariantProps<typeof buttonVariants>;

interface ButtonBaseProps extends NativeButtonProps {
  variant?: Variants["variant"];
  /** Shows a spinner (in place of the icon), sets aria-busy and blocks clicks (duplicate-submit prevention). */
  loading?: boolean;
  /**
   * Icon shown to the left of the label. Every action button carries one; the guard test
   * (button-icons.test.ts) fails for text buttons that have neither `icon` nor `iconless`.
   */
  icon?: IconName;
  /** Deliberate opt-out of the icon rule (link-style text buttons, toggle chips). */
  iconless?: boolean;
  "aria-label"?: string;
}

/** Icon-only buttons (size="icon") must name themselves for assistive tech. */
export type ButtonProps = ButtonBaseProps &
  ({ size: "icon"; "aria-label": string } | { size?: Exclude<Variants["size"], "icon"> });

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant, size, loading, icon, iconless, disabled, children, type = "button", onClick, ...props },
  ref,
) {
  void iconless;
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
      {loading ? <Icon name="spinner" /> : icon ? <Icon name={icon} /> : null}
      {children}
    </button>
  );
});
