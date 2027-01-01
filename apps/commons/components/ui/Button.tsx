import Link from "next/link";
import { forwardRef, type ButtonHTMLAttributes, type ComponentProps, type ReactNode } from "react";

// Buttons (arch redesign FRD, FR-3, FR-6, FR-7). Primary is the forest action
// (cream in dark), secondary a field with a control's edge, ghost a quiet text
// button, danger for destructive actions. 44 px high on a touch screen; with a
// mouse 40, or 36 in dense rows (sm).
export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md";

const base = "inline-flex shrink-0 items-center justify-center gap-2 rounded-sm text-sm font-semibold pointer-coarse:min-h-11 transition-colors duration-150 ease-out focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:pointer-events-none disabled:opacity-55";
const variants: Record<ButtonVariant, string> = {
  primary: "bg-brand-action text-on-brand-action hover:bg-brand-action-hover active:bg-brand-action-active",
  secondary: "border border-control-border bg-surface text-text-primary hover:bg-surface-hover",
  ghost: "text-text-secondary hover:bg-surface-hover hover:text-text-primary",
  danger: "bg-danger-action text-on-danger-action hover:opacity-90",
};
const sizes: Record<ButtonSize, string> = {
  sm: "min-h-9 px-3",
  md: "min-h-10 px-4",
};

export function buttonClasses({ variant = "secondary", size = "md", className = "" }: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}) {
  return `${base} ${variants[variant]} ${sizes[size]} ${className}`.trim();
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize; icon?: ReactNode };

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", icon, className = "", type = "button", children, ...props },
  ref,
) {
  return <button ref={ref} type={type} className={buttonClasses({ variant, size, className })} {...props}>{icon}{children}</button>;
});

export function ButtonLink({ variant = "secondary", size = "md", icon, className = "", children, ...props }: ComponentProps<typeof Link> & { variant?: ButtonVariant; size?: ButtonSize; icon?: ReactNode }) {
  return <Link className={buttonClasses({ variant, size, className })} {...props}>{icon}{children}</Link>;
}
