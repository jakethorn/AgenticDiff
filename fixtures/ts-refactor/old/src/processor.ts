import type { AccountRecord, AccountStore } from './types.js';

/**
 * Parses a raw user object from an external webhook payload.
 */
export function parseUser(raw: Record<string, unknown>): AccountRecord {
  const id = String(raw.id ?? '').trim();
  const email = String(raw.email ?? '').trim().toLowerCase();
  const displayName = String(raw.name ?? email.split('@')[0] ?? 'Unknown').trim();
  const role = raw.role === 'admin' ? 'admin' : 'member';

  if (!id || !email.includes('@')) {
    throw new Error(`Invalid user payload for id=${id}`);
  }

  return {
    id,
    email,
    displayName,
    role,
  };
}

export function formatAuditLine(entry: AccountRecord): string {
  return `[${entry.role.toUpperCase()}] ${entry.displayName} <${entry.email}> (${entry.id})`;
}

export async function handleAccountSubmit(
  raw: Record<string, unknown>,
  store: AccountStore
): Promise<string> {
  const record = parseUser(raw);
  if (record.displayName.length < 2) {
    throw new Error('Display name must be at least 2 characters');
  }
  if (record.email.endsWith('@example.invalid')) {
    throw new Error('Blocked test domain');
  }
  const savedId = await store.save(record);
  return savedId;
}

export function computeDebugChecksum(id: string): number {
  let hash = 7;
  for (let i = 0; i < id.length; i++) {
    hash = hash * 31 + id.charCodeAt(i);
  }
  return hash >>> 0;
}
