/** @fileoverview Shown for addresses that match no page, with the routes people usually want. */
import { Link } from '@/src/lib/router.tsx';
import { buttonVariants } from '@/src/components/ui/button.tsx';
import { usePageSeo } from '@/src/hooks/usePageSeo.ts';

export function NotFoundPage({ path }: { path: string }) {
  usePageSeo({
    title: 'Page not found | Hope Veterinary Services',
    description: 'This page does not exist on the Hope Veterinary Services website.',
    path,
  });
  return (
    <div className="mx-auto max-w-2xl px-4 py-24 sm:px-6">
      <h1 className="font-display text-3xl font-bold tracking-tight text-ink-900">
        We can’t find that page
      </h1>
      <p className="mt-4 text-base leading-relaxed text-ink-600">
        The address may be mistyped, or the page may have moved.
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        <Link to="/" className={buttonVariants()}>
          Go to the homepage
        </Link>
        <Link to="/services" className={buttonVariants({ variant: 'outline' })}>
          See our services
        </Link>
        <Link to="/contact" className={buttonVariants({ variant: 'outline' })}>
          Contact the clinic
        </Link>
      </div>
    </div>
  );
}
