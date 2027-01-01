/**
 * @fileoverview Reusable styled Button primitive built with `class-variance-authority`.
 * Provides brand-consistent variants (`default`, `secondary`, `outline`, `ghost`,
 * `destructive`, `gold`) and sizes (`default`, `sm`, `lg`, `icon`).
 */
import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/src/lib/utils.ts';

const variants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 rounded-md text-sm font-medium transition-[background-color,border-color,color,transform] duration-150 active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest-700 disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        default: 'bg-forest-800 text-white hover:bg-forest-900',
        secondary: 'bg-sage-100 text-ink-900 hover:bg-sage-200',
        outline: 'border border-sage-200 bg-white text-ink-900 hover:bg-sage-50',
        ghost: 'text-ink-700 hover:bg-sage-100 hover:text-ink-900',
        destructive: 'bg-red-700 text-white hover:bg-red-800',
        gold: 'bg-gold-700 text-white hover:bg-gold-800',
      },
      size: {
        default: 'h-10 px-5 py-2',
        sm: 'h-9 px-3.5 text-xs',
        lg: 'h-12 px-6 text-[15px]',
        icon: 'h-10 w-10',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

/** Class names for a button. Use it on links that should look like buttons. */
export function buttonVariants({
  variant,
  size,
  className,
}: {
  variant?: VariantProps<typeof variants>['variant'];
  size?: VariantProps<typeof variants>['size'];
  className?: string;
} = {}) {
  return cn(variants({ variant, size }), className);
}

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof variants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button
      ref={ref}
      className={buttonVariants({ variant, size, className })}
      {...props}
    />
  ),
);
Button.displayName = 'Button';
