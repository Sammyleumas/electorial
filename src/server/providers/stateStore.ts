import fs from 'node:fs';
import path from 'node:path';
import { getSupabaseAdminClient, isSupabaseConfigured } from './supabase.ts';

export const STATE_SNAPSHOT_SCHEMA_VERSION = 1;
const REMOTE_SNAPSHOT_TABLE = 'engine_state_snapshots';
const REMOTE_SNAPSHOT_ROW_ID = 'primary';

export interface PersistedEngineSnapshot {
  schemaVersion: number;
  savedAt: string;
  version?: number;
  state: Record<string, unknown>;
}

let lastKnownRemoteVersion: number | null = null;

export function getLastKnownRemoteSnapshotVersion(): number | null {
  return lastKnownRemoteVersion;
}

export function resetLastKnownRemoteSnapshotVersion(): void {
  lastKnownRemoteVersion = null;
}

/**
 * Atomically writes a JSON snapshot to local disk using write-to-temp + rename
 * so a mid-write crash or restart cannot leave a partially written state file.
 */
export function writeLocalSnapshotAtomic(
  filePath: string,
  snapshot: PersistedEngineSnapshot
): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const payload = JSON.stringify(snapshot);
  fs.writeFileSync(tmpPath, payload, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
}

/**
 * Reads and validates a local JSON snapshot if present.
 * Returns null if the file does not exist or cannot be parsed safely.
 */
export function readLocalSnapshot(filePath: string): PersistedEngineSnapshot | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedEngineSnapshot>;
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      typeof parsed.schemaVersion !== 'number' ||
      typeof parsed.state !== 'object' ||
      parsed.state === null
    ) {
      console.warn('[DEPT-VOTE Persistence] Ignoring malformed local state snapshot.');
      return null;
    }
    return {
      schemaVersion: parsed.schemaVersion,
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : new Date().toISOString(),
      version: typeof parsed.version === 'number' ? parsed.version : undefined,
      state: parsed.state as Record<string, unknown>,
    };
  } catch (err) {
    console.error('[DEPT-VOTE Persistence] Failed to read local state snapshot:', err);
    return null;
  }
}

/**
 * Optional remote Supabase PostgreSQL snapshot reader (used when SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY are configured, e.g. in hosted/serverless deployments).
 */
export async function readRemoteSnapshot(): Promise<PersistedEngineSnapshot | null> {
  if (!isSupabaseConfigured()) return null;
  const client = getSupabaseAdminClient();
  if (!client) return null;
  try {
    let { data, error } = await client
      .from(REMOTE_SNAPSHOT_TABLE)
      .select('schema_version, payload, updated_at, version')
      .eq('id', REMOTE_SNAPSHOT_ROW_ID)
      .maybeSingle();

    // Graceful backward compatibility if migration 012 (version column) is not yet applied
    if (error && (error.code === '42703' || /version/i.test(error.message))) {
      const legacy = await client
        .from(REMOTE_SNAPSHOT_TABLE)
        .select('schema_version, payload, updated_at')
        .eq('id', REMOTE_SNAPSHOT_ROW_ID)
        .maybeSingle();
      data = legacy.data ? { ...legacy.data, version: null } : null;
      error = legacy.error;
    }

    if (error) {
      console.warn(
        `[DEPT-VOTE Persistence] Remote snapshot read skipped (${error.message}). Falling back to local store.`
      );
      return null;
    }
    if (!data || typeof data.payload !== 'object' || data.payload === null) {
      lastKnownRemoteVersion = 0;
      return null;
    }
    const parsedVersion = typeof data.version === 'number' ? data.version : undefined;
    if (parsedVersion !== undefined) {
      lastKnownRemoteVersion = parsedVersion;
    }
    return {
      schemaVersion:
        typeof data.schema_version === 'number'
          ? data.schema_version
          : STATE_SNAPSHOT_SCHEMA_VERSION,
      savedAt:
        typeof data.updated_at === 'string' ? data.updated_at : new Date().toISOString(),
      version: parsedVersion,
      state: data.payload as Record<string, unknown>,
    };
  } catch (err) {
    console.warn('[DEPT-VOTE Persistence] Remote snapshot read error:', err);
    return null;
  }
}

/**
 * Optional remote Supabase PostgreSQL snapshot writer with optimistic version locking
 * when migration 012's `version` column is present.
 */
export async function writeRemoteSnapshot(snapshot: PersistedEngineSnapshot): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;
  const client = getSupabaseAdminClient();
  if (!client) return false;
  try {
    if (lastKnownRemoteVersion !== null && lastKnownRemoteVersion > 0) {
      const nextVersion = lastKnownRemoteVersion + 1;
      const { data: updated, error: updateErr } = await client
        .from(REMOTE_SNAPSHOT_TABLE)
        .update({
          schema_version: snapshot.schemaVersion,
          payload: snapshot.state,
          updated_at: snapshot.savedAt,
          version: nextVersion,
        })
        .eq('id', REMOTE_SNAPSHOT_ROW_ID)
        .eq('version', lastKnownRemoteVersion)
        .select('version')
        .maybeSingle();

      if (!updateErr && updated && typeof updated.version === 'number') {
        lastKnownRemoteVersion = updated.version;
        return true;
      }
      if (!updateErr && !updated) {
        console.warn(
          '[DEPT-VOTE Persistence] Snapshot optimistic version conflict detected — skipping stale overwrite.'
        );
        return false;
      }
      // Fall through to legacy upsert ONLY if the version column has not been migrated yet
      if (updateErr && updateErr.code !== '42703' && !/version/i.test(updateErr.message)) {
        console.warn(
          `[DEPT-VOTE Persistence] Remote snapshot write skipped (${updateErr.message}).`
        );
        return false;
      }
    }

    const { error } = await client.from(REMOTE_SNAPSHOT_TABLE).upsert(
      {
        id: REMOTE_SNAPSHOT_ROW_ID,
        schema_version: snapshot.schemaVersion,
        payload: snapshot.state,
        updated_at: snapshot.savedAt,
      },
      { onConflict: 'id' }
    );
    if (error) {
      console.warn(
        `[DEPT-VOTE Persistence] Remote snapshot write skipped (${error.message}).`
      );
      return false;
    }
    if (lastKnownRemoteVersion === 0) {
      lastKnownRemoteVersion = 1;
    }
    return true;
  } catch (err) {
    console.warn('[DEPT-VOTE Persistence] Remote snapshot write error:', err);
    return false;
  }
}

export function resolveDefaultStateFilePath(): string | null {
  const envPath = process.env.DEPT_VOTE_STATE_FILE?.trim();
  if (envPath === 'disabled' || envPath === 'false') return null;
  if (envPath) return path.resolve(envPath);
  // On Vercel serverless, local disk is read-only / ephemeral; Supabase is authoritative.
  if (process.env.VERCEL) {
    return null;
  }
  return path.resolve(process.cwd(), 'data', 'dept-vote-state.json');
}
