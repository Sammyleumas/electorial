import crypto from 'node:crypto';
import { getSupabaseAdminClient, isSupabaseConfigured } from './supabase.ts';
import { MAX_CANDIDATE_PHOTO_BYTES, validatePhotoDataUri } from '../../shared/sanitize.ts';

export interface PhotoUploadResult {
  photoUrl: string;
  storagePath: string | null;
  storageMode: 'supabase_storage' | 'inline_validated_preview';
  mimeType: string;
  sizeBytes: number;
}

/**
 * Validates and stores a candidate passport photograph.
 * - Verifies MIME allowlist (JPG/PNG/WebP), size limit, and binary magic bytes.
 * - When SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are configured, uploads to the
 *   private `candidate-draft-photos` bucket scoped under `{studentId}/` so no student
 *   can overwrite another student's file.
 * - Falls back to returning the validated data URI when Supabase Storage isn't configured.
 */
export async function uploadCandidatePassportPhoto(input: {
  studentId: string;
  dataUri: string;
  maxBytes?: number;
}): Promise<PhotoUploadResult> {
  const maxBytes = input.maxBytes ?? MAX_CANDIDATE_PHOTO_BYTES;
  const validated = validatePhotoDataUri(input.dataUri, maxBytes);

  if (!isSupabaseConfigured()) {
    return {
      photoUrl: input.dataUri.trim(),
      storagePath: null,
      storageMode: 'inline_validated_preview',
      mimeType: validated.mimeType,
      sizeBytes: validated.sizeBytes,
    };
  }

  const sb = getSupabaseAdminClient()!;
  const safeStudentFolder = input.studentId.replace(/[^a-zA-Z0-9_-]/g, '');
  const objectName = `${safeStudentFolder}/passport_${Date.now()}_${crypto.randomUUID().slice(0, 8)}.${validated.extension}`;

  const { error } = await sb.storage
    .from('candidate-draft-photos')
    .upload(objectName, validated.buffer, {
      contentType: validated.mimeType,
      upsert: false,
      cacheControl: '3600',
    });

  if (error) {
    console.error('[Supabase Photo Upload Error]', error);
    throw new Error('Unable to upload photograph to secure storage. Please try again.');
  }

  const { data: signed, error: signErr } = await sb.storage
    .from('candidate-draft-photos')
    .createSignedUrl(objectName, 60 * 60 * 24 * 7); // 7-day signed URL for reviewer preview

  if (signErr || !signed?.signedUrl) {
    throw new Error('Photograph uploaded, but preview URL could not be generated.');
  }

  return {
    photoUrl: signed.signedUrl,
    storagePath: objectName,
    storageMode: 'supabase_storage',
    mimeType: validated.mimeType,
    sizeBytes: validated.sizeBytes,
  };
}
