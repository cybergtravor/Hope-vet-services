/** @fileoverview Title block shared by the public website pages. */
import type { ReactNode } from 'react';

export function PageHeader({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <header className="border-b border-sage-200 bg-sage-100">
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8 lg:py-14">
        <h1 className="max-w-3xl font-display text-3xl font-bold leading-tight tracking-tight text-forest-950 sm:text-4xl">
          {title}
        </h1>
        {description && (
          <p className="mt-3 max-w-2xl text-lg leading-relaxed text-ink-700">{description}</p>
        )}
        {children}
      </div>
    </header>
  );
}
