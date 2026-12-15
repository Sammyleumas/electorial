/**
 * Shared text, manifesto, and photograph sanitization helpers.
 * Prevents XSS, unsafe HTML/script tags, dangerous URI schemes, and invalid file payloads.
 */

const ALLOWED_IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const MAX_CANDIDATE_PHOTO_BYTES = 10 * 1024 * 1024; // 10 MB

/**
 * Strips HTML tags, script/style blocks, inline event handlers, and dangerous URL protocols.
 * Preserves clean plain text with normalized line breaks so React renders safely without raw HTML.
 */
export function sanitizePlainText(input: string, maxLength?: number): string {
  if (!input) return '';
  let text = String(input);

  // Remove executable/embedded blocks completely along with their contents
  text = text.replace(/<(script|style|iframe|object|embed|svg|math|form)[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  // Remove self-closing dangerous tags
  text = text.replace(/<(script|style|iframe|object|embed|svg|img|link|meta|base)[^>]*\/?>/gi, ' ');
  // Convert common block closing tags & breaks into newlines before stripping remaining HTML
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, '\n');
  // Strip any remaining HTML tags
  text = text.replace(/<\/?[a-zA-Z][^>]*>/g, '');
  // Neutralize dangerous URI schemes
  text = text.replace(/\b(javascript|vbscript|data\s*:\s*text\/html)\s*:/gi, '');
  // Strip inline event-handler style remnants if any
  text = text.replace(/\bon[a-z]+\s*=\s*(['"])[\s\S]*?\1/gi, '');
  // Remove non-printable ASCII control chars except \n and \t
  text = text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  // Normalize excessive blank lines
  text = text.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

  if (typeof maxLength === 'number' && text.length > maxLength) {
    text = text.slice(0, maxLength).trim();
  }
  return text;
}

export function sanitizeStringArray(items: string[] | undefined, maxItems = 12, maxItemLength = 320): string[] {
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => sanitizePlainText(item, maxItemLength))
    .filter((item) => item.length > 0)
    .slice(0, maxItems);
}

export interface ValidatedPhotoDataUri {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  buffer: Buffer;
  extension: 'jpg' | 'png' | 'webp';
  sizeBytes: number;
}

/**
 * Validates raw image bytes by size limit and binary magic numbers (JPG/PNG/WebP).
 * If declaredMimeType is given, requires the binary header to match it strictly.
 */
export function validatePhotoBuffer(
  buffer: Buffer,
  declaredMimeType?: 'image/jpeg' | 'image/png' | 'image/webp',
  maxBytes = MAX_CANDIDATE_PHOTO_BYTES
): ValidatedPhotoDataUri {
  if (buffer.length === 0) {
    throw new Error('Uploaded photograph is empty.');
  }
  if (buffer.length > maxBytes) {
    const mb = (maxBytes / (1024 * 1024)).toFixed(1);
    throw new Error(`Photograph exceeds the maximum allowed size of ${mb} MB.`);
  }

  const isJpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng =
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a;
  const isWebp =
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP';

  const detectedMime: 'image/jpeg' | 'image/png' | 'image/webp' | null = isJpeg
    ? 'image/jpeg'
    : isPng
      ? 'image/png'
      : isWebp
        ? 'image/webp'
        : null;

  if (!detectedMime) {
    throw new Error(
      'File contents do not match the declared image format. Upload a genuine JPG, PNG, or WebP file.'
    );
  }
  if (declaredMimeType && detectedMime !== declaredMimeType) {
    throw new Error(
      'File contents do not match the declared image format. Upload a genuine JPG, PNG, or WebP file.'
    );
  }

  const extension = detectedMime === 'image/jpeg' ? 'jpg' : detectedMime === 'image/png' ? 'png' : 'webp';
  return { mimeType: detectedMime, buffer, extension, sizeBytes: buffer.length };
}

/**
 * Validates a base64 image data URI by MIME allowlist, size limit, and binary magic bytes.
 * Rejects executable files or disguised HTML/SVG payloads.
 */
export function validatePhotoDataUri(
  dataUri: string,
  maxBytes = MAX_CANDIDATE_PHOTO_BYTES
): ValidatedPhotoDataUri {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUri.trim());
  if (!match) {
    throw new Error('Invalid photograph format. Only JPG, JPEG, PNG, or WebP images are permitted.');
  }

  const mimeType = match[1] as 'image/jpeg' | 'image/png' | 'image/webp';
  if (!ALLOWED_IMAGE_MIME.has(mimeType)) {
    throw new Error('Unsupported image MIME type.');
  }

  const base64Clean = match[2].replace(/\s+/g, '');
  const buffer = Buffer.from(base64Clean, 'base64');
  return validatePhotoBuffer(buffer, mimeType, maxBytes);
}

/**
 * Checks whether a persisted photo URL reference is safe to store/serve.
 */
export function isSafePhotoReference(url: string): boolean {
  if (url.startsWith('/src/assets/images/')) return true;
  if (/^https:\/\/[^\s"'<>]+$/i.test(url)) return true;
  if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url)) return true;
  return false;
}
