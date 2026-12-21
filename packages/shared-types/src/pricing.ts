/**
 * Order pricing engine — pure functions shared by the API (authoritative)
 * and the web client (live preview only). All arithmetic is done in paise
 * (integer minor units) with half-up rounding to avoid floating point drift.
 */

export interface TaxConfig {
  /** If true, menu prices already include tax and tax is extracted from the line value. */
  pricesIncludeTax?: boolean;
  /** Round the grand total to the nearest whole currency unit and record the difference. */
  roundOff?: boolean;
  /** Default GST percentage applied when a line has no explicit rate. */
  defaultTaxRate?: number;
}

export interface DiscountInput {
  type: 'PERCENT' | 'AMOUNT';
  value: number;
  reason?: string;
  /** Optional authorization code / approval reference for large discounts. */
  approvedByUserId?: string;
}

export interface OrderLineInput {
  /** Unit price before modifiers and tax (in currency units, e.g. rupees). */
  unitPrice: number;
  quantity: number;
  /** Total modifier price delta for ONE unit of the item. */
  modifiersTotal?: number;
  /** GST percentage for this line (e.g. 5, 12, 18). */
  taxRate: number;
}

export interface ComputedLine {
  /** unitPrice * quantity + modifiersTotal * quantity */
  gross: number;
  /** Apportioned discount for this line */
  discount: number;
  /** Net sales value excluding tax (after discount) */
  net: number;
  /** Tax amount */
  tax: number;
  /** net + tax */
  total: number;
}

export interface ComputedOrderTotals {
  lines: ComputedLine[];
  /** Net sales excluding tax (sum of line.net) */
  subtotal: number;
  /** Total discount given (apportioned across lines) */
  discountTotal: number;
  /** Total tax */
  taxTotal: number;
  /** Round-off adjustment applied to the grand total */
  roundOff: number;
  /** Total payable */
  grandTotal: number;
}

const toPaise = (amount: number): number => Math.round((Number.isFinite(amount) ? amount : 0) * 100);
const fromPaise = (paise: number): number => Math.round(paise) / 100;

/** Round a currency amount to 2 decimals (half-up). */
export function round2(amount: number): number {
  return fromPaise(toPaise(amount));
}

/**
 * Distribute `totalPaise` across weights proportionally using the largest-remainder
 * method so the parts always add up to exactly `totalPaise`.
 */
export function allocateProportional(totalPaise: number, weightsPaise: number[]): number[] {
  const n = weightsPaise.length;
  if (n === 0) return [];
  const totalWeight = weightsPaise.reduce((a, b) => a + b, 0);
  if (totalWeight <= 0 || totalPaise === 0) return weightsPaise.map(() => 0);
  const exact = weightsPaise.map((w) => (totalPaise * w) / totalWeight);
  const floors = exact.map((v) => Math.floor(v));
  let remainder = totalPaise - floors.reduce((a, b) => a + b, 0);
  const order = exact
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; k < order.length && remainder > 0; k++) {
    floors[order[k].i] += 1;
    remainder -= 1;
  }
  return floors;
}

/** Compute discount amount in paise given gross in paise. */
export function computeDiscountPaise(grossPaise: number, discount?: DiscountInput | null): number {
  if (!discount || grossPaise <= 0) return 0;
  let d = 0;
  if (discount.type === 'PERCENT') {
    const pct = Math.min(Math.max(discount.value, 0), 100);
    d = Math.round((grossPaise * pct) / 100);
  } else {
    d = toPaise(Math.max(discount.value, 0));
  }
  return Math.min(Math.max(d, 0), grossPaise);
}

export function computeOrderTotals(
  lines: OrderLineInput[],
  discount?: DiscountInput | null,
  taxConfig: TaxConfig = {},
): ComputedOrderTotals {
  const pricesIncludeTax = taxConfig.pricesIncludeTax === true;
  const roundOffEnabled = taxConfig.roundOff === true;

  const grossPaise = lines.map((l) => {
    const unit = toPaise(l.unitPrice) + toPaise(l.modifiersTotal ?? 0);
    const qty = Math.max(0, Math.round(l.quantity));
    return Math.max(0, unit) * qty;
  });
  const totalGross = grossPaise.reduce((a, b) => a + b, 0);
  const discountPaiseTotal = computeDiscountPaise(totalGross, discount);
  const discountParts = allocateProportional(discountPaiseTotal, grossPaise);

  const computed: ComputedLine[] = [];
  let subtotalPaise = 0;
  let taxPaise = 0;
  let totalPaise = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const gross = grossPaise[i];
    const disc = discountParts[i];
    const discounted = gross - disc;
    const rate = Number.isFinite(line.taxRate) ? Math.max(0, line.taxRate) : (taxConfig.defaultTaxRate ?? 0);
    let net: number;
    let tax: number;
    let total: number;
    if (pricesIncludeTax) {
      // discounted value includes tax: net = discounted / (1 + r)
      const netExact = discounted / (1 + rate / 100);
      net = Math.round(netExact);
      tax = discounted - net;
      total = discounted;
    } else {
      net = discounted;
      tax = Math.round((discounted * rate) / 100);
      total = discounted + tax;
    }
    if (total < 0) total = 0;
    subtotalPaise += net;
    taxPaise += tax;
    totalPaise += total;
    computed.push({
      gross: fromPaise(gross),
      discount: fromPaise(disc),
      net: fromPaise(net),
      tax: fromPaise(tax),
      total: fromPaise(total),
    });
  }

  let roundOffPaise = 0;
  if (roundOffEnabled) {
    const roundedToRupee = Math.round(totalPaise / 100) * 100;
    roundOffPaise = roundedToRupee - totalPaise;
  }

  return {
    lines: computed,
    subtotal: fromPaise(subtotalPaise),
    discountTotal: fromPaise(discountPaiseTotal),
    taxTotal: fromPaise(taxPaise),
    roundOff: fromPaise(roundOffPaise),
    grandTotal: fromPaise(totalPaise + roundOffPaise),
  };
}

/** Format an amount in Indian number format. */
export function formatCurrency(amount: number | string | null | undefined, currency = 'INR'): string {
  const value = typeof amount === 'string' ? Number(amount) : (amount ?? 0);
  const safe = Number.isFinite(value) ? value : 0;
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(safe);
  } catch {
    return `₹${safe.toFixed(2)}`;
  }
}

/** Format a quantity with up to 3 decimals, trimming trailing zeros. */
export function formatQty(qty: number | string | null | undefined, unit?: string): string {
  const value = typeof qty === 'string' ? Number(qty) : (qty ?? 0);
  const safe = Number.isFinite(value) ? value : 0;
  const text = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(safe);
  return unit ? `${text} ${unit}` : text;
}

/** Compute line-level price for display in POS (unit price + modifier deltas) × qty. */
export function lineGross(unitPrice: number, modifiersTotal: number, quantity: number): number {
  return round2((unitPrice + modifiersTotal) * quantity);
}
