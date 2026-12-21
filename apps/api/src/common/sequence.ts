import { randomUUID } from 'node:crypto';

/**
 * Atomically increment and return a per-outlet document sequence.
 * Must be called inside a database transaction.
 */
export async function nextSequence(tx: any, organizationId: string, outletId: string, key: string): Promise<number> {
  const rows = await tx.$queryRaw<{ value: number }[]>`
    INSERT INTO document_sequences (id, "organizationId", "outletId", key, value)
    VALUES (${randomUUID()}::uuid, ${organizationId}::uuid, ${outletId}::uuid, ${key}, 1)
    ON CONFLICT ("outletId", key) DO UPDATE SET value = document_sequences.value + 1
    RETURNING value`;
  return Number(rows[0]?.value ?? 1);
}

export function docNumber(prefix: string, n: number, width = 4): string {
  return `${prefix}-${String(n).padStart(width, '0')}`;
}
