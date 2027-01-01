/**
 * @fileoverview Image wrapper that gracefully falls back to a branded clinic placeholder
 * when an image fails to load (e.g., offline uncached media or broken external URL).
 */
import { useState } from 'react';
import { Stethoscope } from 'lucide-react';
import { resolvePhotoUrl } from '@/src/config/business.ts';
import { cn } from '@/src/lib/utils.ts';

interface SafeImageProps {
  src: string;
  alt: string;
  className?: string;
  wrapperClassName?: string;
  fallbackTitle?: string;
  /** Set for the one large image visible when the page opens; all others load on scroll. */
  priority?: boolean;
  /** Rendered width, as in the HTML `sizes` attribute. */
  sizes?: string;
}

export function SafeImage({
  src,
  alt,
  className,
  wrapperClassName,
  fallbackTitle,
  priority = false,
  sizes = '(min-width: 1024px) 50vw, 100vw',
}: SafeImageProps) {
  const photo = resolvePhotoUrl(src);
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className={cn(
          'flex flex-col items-center justify-center gap-3 bg-gradient-to-br from-sage-100 to-sage-200 p-6 text-center text-forest-800',
          wrapperClassName ?? className,
        )}
        role="img"
        aria-label={alt}
      >
        <Stethoscope className="h-8 w-8 opacity-60" aria-hidden="true" />
        <p className="text-sm font-medium text-ink-700">{fallbackTitle ?? alt}</p>
      </div>
    );
  }

  return (
    <img
      src={photo}
      srcSet={
        photo.startsWith('/images/') && photo.endsWith('-1200.webp')
          ? `${photo.replace('-1200.webp', '-640.webp')} 640w, ${photo} 1200w`
          : undefined
      }
      sizes={sizes}
      alt={alt}
      loading={priority ? 'eager' : 'lazy'}
      fetchPriority={priority ? 'high' : undefined}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={cn('object-cover', className)}
    />
  );
}
