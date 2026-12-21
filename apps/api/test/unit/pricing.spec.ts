import { allocateProportional, computeDiscountPaise, computeOrderTotals } from '@roms/shared-types';

describe('pricing engine (paise-exact order totals)', () => {
  it('computes a simple exclusive-tax line with no round-off', () => {
    const r = computeOrderTotals([{ unitPrice: 100, quantity: 2, taxRate: 5 }], null, { roundOff: true });
    expect(r.subtotal).toBe(200);
    expect(r.taxTotal).toBe(10);
    expect(r.discountTotal).toBe(0);
    expect(r.roundOff).toBe(0);
    expect(r.grandTotal).toBe(210);
    expect(r.lines[0]).toEqual({ gross: 200, discount: 0, net: 200, tax: 10, total: 210 });
  });

  it('applies modifiers before quantity and tax', () => {
    const r = computeOrderTotals([{ unitPrice: 200, quantity: 2, modifiersTotal: 40, taxRate: 5 }], null, {});
    expect(r.lines[0].gross).toBe(480);
    expect(r.lines[0].tax).toBe(24);
    expect(r.grandTotal).toBe(504);
  });

  it('apportions a percentage discount proportionally across lines', () => {
    const r = computeOrderTotals(
      [
        { unitPrice: 300, quantity: 1, taxRate: 5 },
        { unitPrice: 100, quantity: 1, taxRate: 5 },
      ],
      { type: 'PERCENT', value: 10 },
      {},
    );
    expect(r.discountTotal).toBe(40);
    expect(r.lines.map((l) => l.discount)).toEqual([30, 10]);
    expect(r.lines.map((l) => l.net)).toEqual([270, 90]);
    expect(r.taxTotal).toBe(18);
    expect(r.subtotal).toBe(360);
    expect(r.grandTotal).toBe(378);
  });

  it('allocates an amount discount without losing paise', () => {
    const r = computeOrderTotals(
      [
        { unitPrice: 100, quantity: 1, taxRate: 5 },
        { unitPrice: 100, quantity: 1, taxRate: 5 },
        { unitPrice: 100, quantity: 1, taxRate: 5 },
      ],
      { type: 'AMOUNT', value: 1 },
      {},
    );
    expect(r.discountTotal).toBe(1);
    const parts = r.lines.map((l) => Math.round(l.discount * 100));
    expect(parts.reduce((a, b) => a + b, 0)).toBe(100);
    expect(Math.max(...parts) - Math.min(...parts)).toBeLessThanOrEqual(1);
    const sumLineTotals = Math.round(r.lines.reduce((a, l) => a + l.total, 0) * 100);
    expect(sumLineTotals).toBe(Math.round(r.grandTotal * 100));
  });

  it('never discounts more than the gross value', () => {
    const r = computeOrderTotals([{ unitPrice: 100, quantity: 1, taxRate: 5 }], { type: 'AMOUNT', value: 500 }, {});
    expect(r.discountTotal).toBe(100);
    expect(r.grandTotal).toBe(0);
    expect(computeDiscountPaise(10000, { type: 'AMOUNT', value: 500 })).toBe(10000);
  });

  it('handles tax-inclusive pricing (back-calculates net and tax)', () => {
    const r = computeOrderTotals([{ unitPrice: 105, quantity: 1, taxRate: 5 }], null, { pricesIncludeTax: true });
    expect(r.lines[0].net).toBe(100);
    expect(r.lines[0].tax).toBe(5);
    expect(r.lines[0].total).toBe(105);
    expect(r.subtotal).toBe(100);
    expect(r.taxTotal).toBe(5);
    expect(r.grandTotal).toBe(105);
  });

  it('applies round-off to the nearest rupee only when enabled', () => {
    const lines = [{ unitPrice: 99.5, quantity: 1, taxRate: 5 }];
    const rounded = computeOrderTotals(lines, null, { roundOff: true });
    // net 99.50, tax round(4.975) = 4.98 => total 104.48 => rounded to 104.00
    expect(rounded.subtotal).toBe(99.5);
    expect(rounded.taxTotal).toBe(4.98);
    expect(rounded.roundOff).toBe(-0.48);
    expect(rounded.grandTotal).toBe(104);

    const exact = computeOrderTotals(lines, null, { roundOff: false });
    expect(exact.roundOff).toBe(0);
    expect(exact.grandTotal).toBe(104.48);
  });

  it('uses different tax rates per line', () => {
    const r = computeOrderTotals(
      [
        { unitPrice: 100, quantity: 1, taxRate: 5 },
        { unitPrice: 100, quantity: 1, taxRate: 12 },
        { unitPrice: 100, quantity: 1, taxRate: 0 },
      ],
      null,
      {},
    );
    expect(r.taxTotal).toBe(17);
    expect(r.lines.map((l) => l.tax)).toEqual([5, 12, 0]);
    expect(r.grandTotal).toBe(317);
  });

  it('allocateProportional is exact and deterministic', () => {
    expect(allocateProportional(100, [1, 1, 1]).reduce((a, b) => a + b, 0)).toBe(100);
    expect(allocateProportional(0, [100, 200])).toEqual([0, 0]);
    expect(allocateProportional(50, [0, 0])).toEqual([0, 0]);
    const parts = allocateProportional(1000, [3333, 3333, 3334]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(1000);
  });

});
