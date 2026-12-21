import { Prisma } from '@prisma/client';

function isDecimal(value: unknown): value is Prisma.Decimal {
  // Prisma bundles a minified decimal.js build, so constructor names are not stable.
  // Use the runtime's own Decimal type guard instead of inspecting the constructor.
  const DecimalType = Prisma.Decimal as any;
  if (DecimalType && typeof DecimalType.isDecimal === 'function') return DecimalType.isDecimal(value);
  return typeof value === 'object' && value !== null && typeof (value as { toNumber?: unknown }).toNumber === 'function';
}

/** Recursively convert Prisma Decimal → number and Date → ISO string for JSON responses. */
export function serialize<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString() as unknown as T;
  if (isDecimal(value)) return value.toNumber() as unknown as T;
  if (Array.isArray(value)) return value.map((v) => serialize(v)) as unknown as T;
  if (typeof value === 'object') {
    if (Buffer.isBuffer(value)) return value as unknown as T;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = serialize(v);
    }
    return out as T;
  }
  return value;
}

/** JSON-safe snapshot for audit logs. */
export function toJson(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined) return undefined;
  const serialized = serialize(value);
  return JSON.parse(JSON.stringify(serialized ?? null)) as Prisma.InputJsonValue;
}
