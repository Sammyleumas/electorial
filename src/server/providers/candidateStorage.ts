import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseAdminClient, isSupabaseConfigured } from './supabase.ts';
import {
  MAX_CANDIDATE_PHOTO_BYTES,
  validatePhotoBuffer,
  validatePhotoDataUri,
} from '../../shared/sanitize.ts';

const DRAFT_PHOTO_BUCKET = 'candidate-draft-photos';
const PORTRAIT_PHOTO_BUCKET = 'candidate-portraits';
const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

export interface PhotoUploadResult {
  photoUrl: string;
  storagePath: string | null;
  storageMode: 'supabase_storage' | 'inline_validated_preview';
  mimeType: string;
  sizeBytes: number;
}

export interface SignedPhotoUploadTarget {
  mode: 'signed_upload';
  signedUrl: string;
  token: string;
  storagePath: string;
}

function formatSupabaseStorageError(error: { message?: string; statusCode?: string | number }): string {
  const msg = String(error.message ?? '').trim();
  if (/maximum allowed size|payload too large|entity too large|413/i.test(msg)) {
    return 'Photograph exceeds the storage bucket size limit (max 10.0 MB).';
  }
  if (/mime type|not supported|invalid content/i.test(msg)) {
    return 'Unsupported photograph format. Upload a JPG, JPEG, PNG, or WebP image.';
  }
  if (/row-level security|unauthorized|invalid jwt|permission|forbidden|401|403/i.test(msg)) {
    return 'Storage authorization failed. Verify SUPABASE_SERVICE_ROLE_KEY is set correctly on the server.';
  }
  if (/bucket not found/i.test(msg)) {
    return 'Storage bucket "candidate-draft-photos" is not initialized in Supabase Storage.';
  }
  return msg
    ? `Unable to upload photograph to secure storage (${msg}).`
    : 'Unable to upload photograph to secure storage. Please try again.';
}

async function ensureBucketReady(
  sb: SupabaseClient,
  bucketId: string,
  isPublic: boolean,
  maxBytes: number
): Promise<{ ok: boolean; errorMessage?: string }> {
  const { data: existing, error: getErr } = await sb.storage.getBucket(bucketId);

  if (existing) {
    const currentLimit =
      typeof existing.file_size_limit === 'number' ? existing.file_size_limit : 0;
    if (currentLimit < maxBytes) {
      const { error: updateErr } = await sb.storage.updateBucket(bucketId, {
        public: isPublic,
        fileSizeLimit: maxBytes,
        allowedMimeTypes: ALLOWED_MIME_TYPES,
      });
      if (updateErr) {
        console.warn(`[Supabase Bucket Update Warning] ${bucketId}:`, updateErr.message);
      }
    }
    return { ok: true };
  }

  // Only attempt creation if bucket wasn't found (or getBucket failed with not-found)
  const { error: createErr } = await sb.storage.createBucket(bucketId, {
    public: isPublic,
    fileSizeLimit: maxBytes,
    allowedMimeTypes: ALLOWED_MIME_TYPES,
  });

  if (createErr) {
    // Handle concurrent creation race or permission error gracefully
    if (/already exists/i.test(createErr.message ?? '')) {
      return { ok: true };
    }
    console.error(`[Supabase Bucket Provision Error] ${bucketId}:`, getErr ?? createErr);
    return { ok: false, errorMessage: formatSupabaseStorageError(createErr) };
  }

  return { ok: true };
}

async function ensureDraftAndPortraitBuckets(sb: SupabaseClient, maxBytes: number): Promise<void> {
  const draftCheck = await ensureBucketReady(sb, DRAFT_PHOTO_BUCKET, false, maxBytes);
  if (!draftCheck.ok && draftCheck.errorMessage) {
    console.warn('[Supabase Draft Bucket Check]', draftCheck.errorMessage);
  }
  // Best-effort bump for public candidate-portraits bucket too
  void ensureBucketReady(sb, PORTRAIT_PHOTO_BUCKET, true, maxBytes).catch(() => undefined);
}

/**
 * Generates a scoped Supabase Storage signed upload URL so candidates can upload
 * up to 10 MB directly without hitting serverless function body size caps (4.5 MB on Vercel).
 * Returns null when Supabase is not configured so caller falls back to data URI upload.
 */
export async function createCandidatePhotoSignedUpload(input: {
  studentId: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  sizeBytes: number;
  maxBytes?: number;
}): Promise<SignedPhotoUploadTarget | null> {
  const maxBytes = input.maxBytes ?? MAX_CANDIDATE_PHOTO_BYTES;
  if (input.sizeBytes <= 0) {
    throw new Error('Uploaded photograph is empty.');
  }
  if (input.sizeBytes > maxBytes) {
    const mb = (maxBytes / (1024 * 1024)).toFixed(1);
    throw new Error(`Photograph exceeds the maximum allowed size of ${mb} MB.`);
  }
  if (!ALLOWED_MIME_TYPES.includes(input.mimeType)) {
    throw new Error('Invalid photograph format. Only JPG, JPEG, PNG, or WebP images are permitted.');
  }

  if (!isSupabaseConfigured()) {
    return null;
  }

  const sb = getSupabaseAdminClient()!;
  await ensureDraftAndPortraitBuckets(sb, maxBytes);

  const safeStudentFolder = input.studentId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeStudentFolder) {
    throw new Error('Invalid student identifier for photograph storage.');
  }
  const ext = input.mimeType === 'image/jpeg' ? 'jpg' : input.mimeType === 'image/png' ? 'png' : 'webp';
  const objectName = `${safeStudentFolder}/passport_${Date.now()}_${crypto.randomUUID().slice(0, 8)}.${ext}`;

  const { data, error } = await sb.storage
    .from(DRAFT_PHOTO_BUCKET)
    .createSignedUploadUrl(objectName);

  if (error || !data?.signedUrl) {
    console.error('[Supabase Signed Upload URL Error]', error);
    throw new Error(formatSupabaseStorageError(error ?? {}));
  }

  return {
    mode: 'signed_upload',
    signedUrl: data.signedUrl,
    token: data.token,
    storagePath: objectName,
  };
}

/**
 * Verifies a directly uploaded Supabase Storage object (owner-folder match, size limit,
 * and binary magic bytes) and returns a 7-day signed preview URL.
 * Immediately deletes rejected or spoofed uploads from storage.
 */
export async function confirmCandidatePhotoSignedUpload(input: {
  studentId: string;
  storagePath: string;
  maxBytes?: number;
}): Promise<PhotoUploadResult> {
  const maxBytes = input.maxBytes ?? MAX_CANDIDATE_PHOTO_BYTES;
  const sb = getSupabaseAdminClient();
  if (!sb) {
    throw new Error('Secure storage is not configured on this server.');
  }

  const safeStudentFolder = input.studentId.replace(/[^a-zA-Z0-9_-]/g, '');
  const cleanPath = input.storagePath.trim();
  if (
    !safeStudentFolder ||
    !cleanPath.startsWith(`${safeStudentFolder}/`) ||
    cleanPath.includes('..') ||
    cleanPath.includes('\\')
  ) {
    throw new Error('Unauthorized storage path for candidate photograph.');
  }

  const { data: blob, error: downloadErr } = await sb.storage
    .from(DRAFT_PHOTO_BUCKET)
    .download(cleanPath);

  if (downloadErr || !blob) {
    console.error('[Supabase Photo Verify Download Error]', downloadErr);
    throw new Error('Uploaded photograph could not be verified in secure storage. Please try again.');
  }

  const buffer = Buffer.from(await blob.arrayBuffer());
  let validated;
  try {
    validated = validatePhotoBuffer(buffer, undefined, maxBytes);
  } catch (err) {
    await sb.storage.from(DRAFT_PHOTO_BUCKET).remove([cleanPath]).catch(() => undefined);
    throw err;
  }

  const { data: signed, error: signErr } = await sb.storage
    .from(DRAFT_PHOTO_BUCKET)
    .createSignedUrl(cleanPath, 60 * 60 * 24 * 7);

  if (signErr || !signed?.signedUrl) {
    throw new Error('Photograph uploaded, but preview URL could not be generated.');
  }

  return {
    photoUrl: signed.signedUrl,
    storagePath: cleanPath,
    storageMode: 'supabase_storage',
    mimeType: validated.mimeType,
    sizeBytes: validated.sizeBytes,
  };
}

/**
 * Validates and stores a candidate passport photograph via base64 data URI.
 * - Verifies MIME allowlist (JPG/PNG/WebP), size limit (10 MB), and binary magic bytes.
 * - Auto-ensures the private `candidate-draft-photos` bucket exists and supports up to 10 MB.
 * - Falls back to inline validated data URI when Supabase Storage isn't configured.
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
  await ensureDraftAndPortraitBuckets(sb, maxBytes);

  const safeStudentFolder = input.studentId.replace(/[^a-zA-Z0-9_-]/g, '');
  const objectName = `${safeStudentFolder}/passport_${Date.now()}_${crypto.randomUUID().slice(0, 8)}.${validated.extension}`;

  let { error } = await sb.storage
    .from(DRAFT_PHOTO_BUCKET)
    .upload(objectName, validated.buffer, {
      contentType: validated.mimeType,
      upsert: false,
      cacheControl: '3600',
    });

  // Retry once after force-updating bucket limits if an old 2 MB bucket cap rejected it
  if (error && /bucket|size|limit|413/i.test(error.message ?? '')) {
    await ensureDraftAndPortraitBuckets(sb, maxBytes);
    const retry = await sb.storage
      .from(DRAFT_PHOTO_BUCKET)
      .upload(objectName, validated.buffer, {
        contentType: validated.mimeType,
        upsert: false,
        cacheControl: '3600',
      });
    error = retry.error;
  }

  if (error) {
    console.error('[Supabase Photo Upload Error]', error);
    throw new Error(formatSupabaseStorageError(error));
  }

  const { data: signed, error: signErr } = await sb.storage
    .from(DRAFT_PHOTO_BUCKET)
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

/**
 * Copies a candidate's draft passport image from the private 7-day signed bucket
 * into the permanent public `candidate-portraits` bucket when officially published
 * so published candidate photos never break when the draft signed URL expires.
 */
export async function promoteDraftPhotoToPublicPortrait(input: {
  candidateId: string;
  photoUrl: string | null;
}): Promise<string | null> {
  const raw = input.photoUrl?.trim();
  if (!raw || !isSupabaseConfigured()) return input.photoUrl;
  if (raw.startsWith('data:') || raw.includes(`/${PORTRAIT_PHOTO_BUCKET}/`)) {
    return raw;
  }

  const draftMarker = `/object/sign/${DRAFT_PHOTO_BUCKET}/`;
  const idx = raw.indexOf(draftMarker);
  if (idx === -1) return raw;

  const afterMarker = raw.slice(idx + draftMarker.length);
  const draftPath = decodeURIComponent(afterMarker.split('?')[0] ?? '').trim();
  if (!draftPath || draftPath.includes('..')) return raw;

  const sb = getSupabaseAdminClient();
  if (!sb) return raw;

  await ensureBucketReady(sb, PORTRAIT_PHOTO_BUCKET, true, MAX_CANDIDATE_PHOTO_BYTES);

  const { data: blob, error: dlErr } = await sb.storage
    .from(DRAFT_PHOTO_BUCKET)
    .download(draftPath);
  if (dlErr || !blob) {
    console.warn('[Supabase Portrait Promote Download Warning]', dlErr?.message);
    return raw;
  }

  const buffer = Buffer.from(await blob.arrayBuffer());
  const validated = validatePhotoBuffer(buffer, undefined, MAX_CANDIDATE_PHOTO_BYTES);
  const safeCandId = input.candidateId.replace(/[^a-zA-Z0-9_-]/g, '') || 'cand';
  const publicPath = `${safeCandId}/portrait_${Date.now()}.${validated.extension}`;

  const { error: upErr } = await sb.storage
    .from(PORTRAIT_PHOTO_BUCKET)
    .upload(publicPath, validated.buffer, {
      contentType: validated.mimeType,
      upsert: true,
      cacheControl: '86400',
    });
  if (upErr) {
    console.warn('[Supabase Portrait Promote Upload Warning]', upErr.message);
    return raw;
  }

  const { data: pubData } = sb.storage.from(PORTRAIT_PHOTO_BUCKET).getPublicUrl(publicPath);
  return pubData?.publicUrl || raw;
}
