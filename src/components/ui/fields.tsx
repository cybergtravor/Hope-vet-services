/**
 * @fileoverview Reusable form control primitives (`Input`, `Textarea`, `Select`, `Label`)
 * styled with the clinic's Tailwind CSS theme tokens and accessible focus indicators.
 */
import * as React from 'react';
import { cn } from '@/src/lib/utils.ts';

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, type = 'text', ...props }, ref) => (
  <input
    ref={ref}
    type={type}
    className={cn(
      'flex h-10 w-full rounded-md border border-sage-200 bg-white px-3.5 py-2 text-sm text-ink-900 placeholder:text-ink-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-forest-700 disabled:cursor-not-allowed disabled:opacity-50',
      className,
    )}
    {...props}
  />
));
Input.displayName = 'Input';

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(
      'flex min-h-[96px] w-full rounded-md border border-sage-200 bg-white px-3.5 py-2.5 text-sm text-ink-900 placeholder:text-ink-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-forest-700 disabled:cursor-not-allowed disabled:opacity-50',
      className,
    )}
    {...props}
  />
));
Textarea.displayName = 'Textarea';

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, children, ...props }, ref) => (
  <select
    ref={ref}
    className={cn(
      'flex h-10 w-full rounded-md border border-sage-200 bg-white px-3 py-2 text-sm text-ink-900 transition-colors focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-forest-700 disabled:cursor-not-allowed disabled:opacity-50',
      className,
    )}
    {...props}
  >
    {children}
  </select>
));
Select.displayName = 'Select';

export const Label = React.forwardRef<
  HTMLLabelElement,
  React.LabelHTMLAttributes<HTMLLabelElement>
>(({ className, ...props }, ref) => (
  <label
    ref={ref}
    className={cn('text-sm font-medium text-ink-900 leading-none', className)}
    {...props}
  />
));
Label.displayName = 'Label';
