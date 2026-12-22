import {
  BillScanAiService,
  computeUnitCostInBase,
  matchInventoryItem,
  matchUnitCode,
  parseAiJsonText,
  type CatalogItemLite,
  type UomLite,
} from '../../src/modules/inventory/bill-scan-ai.service';

const UOMS: UomLite[] = [
  { id: 'u-g', code: 'G', name: 'Gram', kind: 'WEIGHT', factorToBase: 1 },
  { id: 'u-kg', code: 'KG', name: 'Kilogram', kind: 'WEIGHT', factorToBase: 1000 },
  { id: 'u-ml', code: 'ML', name: 'Millilitre', kind: 'VOLUME', factorToBase: 1 },
  { id: 'u-l', code: 'L', name: 'Litre', kind: 'VOLUME', factorToBase: 1000 },
  { id: 'u-pcs', code: 'PCS', name: 'Piece', kind: 'COUNT', factorToBase: 1 },
  { id: 'u-dz', code: 'DOZEN', name: 'Dozen', kind: 'COUNT', factorToBase: 12 },
];

const CATALOG: CatalogItemLite[] = [
  { id: 'i-tom', sku: 'VEG-001', name: 'Tomato', categoryId: 'c-veg', baseUnitId: 'u-g', baseUnitCode: 'G', baseUnitKind: 'WEIGHT', costPerBaseUnit: 0.045 },
  { id: 'i-pan', sku: 'DAI-001', name: 'Paneer', categoryId: 'c-dai', baseUnitId: 'u-g', baseUnitCode: 'G', baseUnitKind: 'WEIGHT', costPerBaseUnit: 0.42 },
  { id: 'i-but', sku: 'DAI-002', name: 'Butter', categoryId: 'c-dai', baseUnitId: 'u-g', baseUnitCode: 'G', baseUnitKind: 'WEIGHT', costPerBaseUnit: 0.56 },
  { id: 'i-crm', sku: 'DAI-003', name: 'Fresh Cream', categoryId: 'c-dai', baseUnitId: 'u-ml', baseUnitCode: 'ML', baseUnitKind: 'VOLUME', costPerBaseUnit: 0.28 },
  { id: 'i-gm', sku: 'SPC-001', name: 'Garam Masala', categoryId: 'c-spc', baseUnitId: 'u-g', baseUnitCode: 'G', baseUnitKind: 'WEIGHT', costPerBaseUnit: 0.65 },
];

describe('bill-scan AI helpers', () => {
  it('matches exact, SKU, branded, and fuzzy product names', () => {
    expect(matchInventoryItem('Tomato', CATALOG).item?.id).toBe('i-tom');
    expect(matchInventoryItem('DAI-001', CATALOG).item?.id).toBe('i-pan');
    expect(matchInventoryItem('Amul Butter', CATALOG).item?.id).toBe('i-but');
    expect(matchInventoryItem('Fresh Malai Paneer', CATALOG).item?.id).toBe('i-pan');
    expect(matchInventoryItem('Red Tomato (Hybrid)', CATALOG).item?.id).toBe('i-tom');
    expect(matchInventoryItem('Garam Masala Whole', CATALOG).item?.id).toBe('i-gm');

    const unmatched = matchInventoryItem('Kasuri Methi (Dried)', CATALOG);
    expect(unmatched.item).toBeNull();
  });

  it('normalizes receipt unit abbreviations to org UOM records', () => {
    expect(matchUnitCode('gms', UOMS)?.code).toBe('G');
    expect(matchUnitCode('Kgs.', UOMS)?.code).toBe('KG');
    expect(matchUnitCode('ltr', UOMS)?.code).toBe('L');
    expect(matchUnitCode('nos', UOMS)?.code).toBe('PCS');
    expect(matchUnitCode('dzn', UOMS)?.code).toBe('DOZEN');
  });

  it('converts bill unit prices to cost per base unit accurately', () => {
    const kg = { kind: 'WEIGHT', factorToBase: 1000 };
    const g = { kind: 'WEIGHT', factorToBase: 1 };
    const pcs = { kind: 'COUNT', factorToBase: 1 };
    const dz = { kind: 'COUNT', factorToBase: 12 };

    expect(computeUnitCostInBase(430, kg, g)).toBe(0.43);
    expect(computeUnitCostInBase(0.5, g, g)).toBe(0.5);
    expect(computeUnitCostInBase(120, dz, pcs)).toBe(10);
    expect(computeUnitCostInBase(0, kg, g)).toBe(0);
  });

  it('parses raw JSON and markdown-fenced JSON defensively', () => {
    expect(parseAiJsonText('{"billType":"STOCK_IN","items":[]}')).toEqual({ billType: 'STOCK_IN', items: [] });
    expect(parseAiJsonText('```json\n{"billType":"STOCK_OUT","items":[]}\n```')).toEqual({ billType: 'STOCK_OUT', items: [] });
    expect(parseAiJsonText('Result:\n{"summary":"ok","items":[]}\nDone.')).toEqual({ summary: 'ok', items: [] });
    expect(() => parseAiJsonText('no json here')).toThrow();
  });

  it('builds a coherent demo extraction matched against the live catalog', () => {
    const svc = new BillScanAiService();
    const res = svc.buildDemoExtraction(CATALOG, UOMS, [{ id: 'm-1', name: 'Paneer Butter Masala', recipeId: null }]);
    expect(res.isDemo).toBe(true);
    expect(res.items.length).toBeGreaterThanOrEqual(5);
    expect(res.items.some((i) => i.matchedInventoryItemId === 'i-pan')).toBe(true);
    expect(res.items.some((i) => i.isNewSuggested)).toBe(true);
    expect(res.suggestedMenuItemId).toBe('m-1');
  });
});
