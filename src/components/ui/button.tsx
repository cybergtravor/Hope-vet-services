/**
 * @fileoverview Reusable styled Button primitive built with `class-variance-authority`.
 * Provides brand-consistent variants (`default`, `secondary`, `outline`, `ghost`,
 * `destructive`, `gold`) and sizes (`default`, `sm`, `lg`, `icon`).
 */
import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/src/lib/utils.ts';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 rounded-md text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest-700 disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        default: 'bg-forest-800 text-white hover:bg-forest-900',
        secondary: 'bg-sage-100 text-ink-900 hover:bg-sage-200',
        outline: 'border border-sage-200 bg-white text-ink-900 hover:bg-sage-50',
        ghost: 'text-ink-700 hover:bg-sage-100 hover:text-ink-900',
        destructive: 'bg-red-700 text-white hover:bg-red-800',
        gold: 'bg-gold-500 text-white hover:bg-gold-600',
      },
      size: {
        default: 'h-10 px-5 py-2',
        sm: 'h-9 px-3.5 text-xs',
        lg: 'h-11 px-6 text-sm',
        icon: 'h-10 w-10',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button
      ref={ref}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  ),
);
Button.displayName = 'Button';
