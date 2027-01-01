/**
 * @fileoverview Binary magic-byte validation for uploaded media and PDF documents.
 *
 * Ensures an uploaded file's actual leading bytes match its declared MIME type so
 * disguised HTML, SVG, or script files cannot be written to disk under an image/PDF extension.
 */

export type AllowedUploadMime =
  | 'image/jpeg'
  | 'image/png'
  | 'image/webp'
  | 'application/pdf';

/**
 * Verifies that `buffer` starts with the genuine binary file signature (magic bytes)
 * corresponding to `mimeType`. Returns `false` for empty, truncated, or mismatched files.
 */
export function hasValidFileSignature(buffer: Buffer, mimeType: string): boolean {
  if (!buffer || buffer.length < 4) return false;

  switch (mimeType) {
    case 'image/jpeg':
      // JPEG SOI marker: FF D8 FF
      return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case 'image/png':
      // PNG signature: 89 50 4E 47 0D 0A 1A 0A
      return (
        buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a
      );
    case 'image/webp':
      // WebP RIFF container: "RIFF" + 4-byte size + "WEBP"
      return (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    case 'application/pdf':
      // PDF header: "%PDF-"
      return buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    default:
      return false;
  }
}

/** Escapes special XML characters to prevent XML injection in dynamic sitemaps. */
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
