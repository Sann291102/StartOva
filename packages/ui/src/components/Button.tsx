import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from '../lib/cn';

export type ButtonVariant = 'primary' | 'outline' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const base =
  'inline-flex min-h-control items-center justify-center gap-[7px] whitespace-nowrap rounded-control border text-[14px] ' +
  'transition-colors duration-micro ease-standard ' +
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ' +
  'disabled:opacity-55 disabled:pointer-events-none';

const variants: Record<ButtonVariant, string> = {
  // the one main action of a section
  primary: 'border-fill bg-fill font-semibold text-fill-on hover:opacity-90',
  // every other action
  outline: 'border-border2 bg-card text-text hover:bg-hover',
  ghost: 'border-transparent text-accent hover:bg-hover',
  // reserved for genuinely destructive actions, not sell-side market context
  danger: 'border-down bg-card text-down-text hover:bg-hover',
};

const sizes: Record<ButtonSize, string> = {
  sm: 'px-2.5',
  md: 'px-3.5',
};

/**
 * The button style recipe, exported so non-button elements (e.g. a Next.js
 * `<Link>`) can be styled identically WITHOUT duplicating the class set —
 * `<Link className={buttonClasses({ variant: 'outline' })}>`. This keeps the
 * design system framework-agnostic (no next/link dependency in the package).
 */
export function buttonClasses(opts?: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
}): string {
  const { variant = 'primary', size = 'md', className } = opts ?? {};
  return cn(base, variants[variant], sizes[size], className);
}

/**
 * The button of the design: 34px high, 44px for a finger. One filled button per
 * section. A dangerous one is named after what it does.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', className, type, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type ?? 'button'}
      className={buttonClasses({ variant, size, className })}
      {...props}
    />
  );
});
