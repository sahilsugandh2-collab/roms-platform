export type Tone = 'green' | 'red' | 'amber' | 'blue' | 'slate' | 'violet' | 'teal' | 'cyan';

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function inr(value: unknown): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return '₹0.00';
  return inrFormatter.format(n);
}

export function qty(value: unknown): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return '0';
  return n.toLocaleString('en-IN', { maximumFractionDigits: 3 });
}

export function num(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function fmtDate(value?: string | Date | null): string {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function fmtDateTime(value?: string | Date | null): string {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true });
}

export function fmtTime(value?: string | Date | null): string {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
}

export function titleCase(value?: string | null): string {
  if (!value) return '—';
  return value
    .toLowerCase()
    .split(/[\s_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function errMsg(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  return 'Something went wrong';
}

export function todayISO(): string {
  const d = new Date();
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 10);
}

export function daysAgoISO(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 10);
}

export function minutesSince(value?: string | Date | null): number {
  if (!value) return 0;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return 0;
  return Math.max(0, Math.round((Date.now() - d.getTime()) / 60000));
}

const TONES: Record<string, Tone> = {
  // positives
  COMPLETED: 'green', PAID: 'green', APPROVED: 'green', VERIFIED: 'green', RECEIVED: 'green', PROCESSED: 'green',
  ACTIVE: 'green', AVAILABLE: 'green', CLOSED: 'green', PRESENT: 'green', OK: 'green', FULLY_RECEIVED: 'green',
  // in-flight
  NEW: 'blue', CONFIRMED: 'violet', ACCEPTED: 'blue', IN_PROGRESS: 'amber', READY: 'teal', SERVED: 'cyan', PARTIALLY_READY: 'amber',
  // waiting
  PENDING: 'slate', SUBMITTED: 'blue', OPEN: 'amber', UNPAID: 'slate', PARTIAL: 'amber', PARTIALLY_PAID: 'amber',
  ISSUED: 'blue', SHIPPED: 'blue', IN_TRANSIT: 'blue', DRAFT: 'slate', OCCUPIED: 'amber', RESERVED: 'violet',
  // negatives / exceptions
  CANCELLED: 'red', REJECTED: 'red', FAILED: 'red', VOID: 'red', REVOKED: 'red', ABSENT: 'red', LATE: 'red', EXPIRED: 'red',
  PARTIALLY_REFUNDED: 'amber', REFUNDED: 'red', NOT_OK: 'red', INACTIVE: 'slate',
  // priorities
  HIGH: 'red', URGENT: 'red', CRITICAL: 'red', MEDIUM: 'amber', LOW: 'slate',
};

export function statusTone(status?: string | null): Tone {
  if (!status) return 'slate';
  return TONES[String(status).toUpperCase()] ?? 'slate';
}

export const TONE_CLASSES: Record<Tone, string> = {
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  red: 'bg-rose-50 text-rose-700 ring-rose-600/20',
  amber: 'bg-amber-50 text-amber-700 ring-amber-600/20',
  blue: 'bg-blue-50 text-blue-700 ring-blue-600/20',
  slate: 'bg-slate-100 text-slate-600 ring-slate-500/20',
  violet: 'bg-violet-50 text-violet-700 ring-violet-600/20',
  teal: 'bg-teal-50 text-teal-700 ring-teal-600/20',
  cyan: 'bg-cyan-50 text-cyan-700 ring-cyan-600/20',
};

/** Normalise any thrown value to a toast-friendly message. */
export function toastErr(err: unknown): string {
  const msg = errMsg(err);
  return msg.length > 220 ? `${msg.slice(0, 217)}…` : msg;
}
