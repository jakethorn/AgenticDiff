import type { AccountRecord, AccountStore } from './types.js';

export function buildDefaultHeaders(tenantId: string): Record<string, string> {
  return {
    'x-tenant-id': tenantId.trim(),
    'x-client-version': '2.1.0',
    'content-type': 'application/json',
  };
}

export function formatAuditLine(entry: AccountRecord): string {
  return `[${entry.role.toUpperCase()}] ${entry.displayName} <${entry.email}> (${entry.id})`;
}

/**
 * Normalizes a raw account payload from an external webhook.
 */
export function normalizeAccount(
  raw: Record<string, unknown>,
  strict = true
): AccountRecord {
  const id = String(raw.id ?? '').trim();
  const email = String(raw.email ?? '').trim().toLowerCase();
  const displayName = String(raw.name ?? email.split('@')[0] ?? 'Unknown').trim();
  const role = raw.role === 'admin' ? 'admin' : 'member';

  if (strict && (!id || !email.includes('@'))) {
    throw new Error(`Invalid account payload for id=${id}`);
  }

  return {
    id,
    email,
    displayName,
    role,
    strictVerified: strict,
    normalizedAt: new Date().toISOString(),
  };
}

export function validateAccountPayload(record: AccountRecord): void {
  if (record.displayName.length < 2) {
    throw new Error('Display name must be at least 2 characters');
  }
  if (record.email.endsWith('@example.invalid')) {
    throw new Error('Blocked test domain');
  }
}

export async function persistAccountRecord(
  raw: Record<string, unknown>,
  store: AccountStore
): Promise<string> {
  const record = normalizeAccount(raw, true);
  validateAccountPayload(record);
  return store.save(record);
}

export function computeDebugChecksum(id: string): number {
  let hash = 7;
  for (let i = 0; i < id.length; i++) {
    hash = hash * 37 + id.charCodeAt(i);
  }
  console.log('[debug-checksum]', id, hash >>> 0);
  return hash >>> 0;
}
