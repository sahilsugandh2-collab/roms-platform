import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { round4 } from '../../common/dates';

export interface CatalogItemLite {
  id: string;
  sku: string;
  name: string;
  categoryId: string | null;
  baseUnitId: string;
  baseUnitCode: string;
  baseUnitKind: string;
  costPerBaseUnit: number;
}

export interface UomLite {
  id: string;
  code: string;
  name: string;
  kind: string;
  factorToBase: number;
}

export interface MenuItemLite {
  id: string;
  name: string;
  recipeId: string | null;
}

export interface AnalyzedBillItem {
  rawName: string;
  matchedInventoryItemId: string | null;
  matchedInventoryItemName: string | null;
  matchConfidence: number;
  quantity: number;
  unitId: string | null;
  unitCode: string;
  unitPrice: number;
  lineTotal: number;
  categoryGuess: string | null;
  notes: string | null;
  isNewSuggested: boolean;
}

export interface AnalyzedBillResult {
  isDemo: boolean;
  aiProvider: string;
  aiModel: string;
  vendorName: string | null;
  billNumber: string | null;
  billDate: string | null;
  currency: string;
  totalAmount: number | null;
  billType: 'STOCK_IN' | 'STOCK_OUT';
  suggestedRecipeName: string | null;
  suggestedMenuItemId: string | null;
  summary: string;
  items: AnalyzedBillItem[];
  warnings: string[];
}

const aiRawItemSchema = z.object({
  rawName: z.string().min(1),
  matchedInventoryItemId: z.string().nullable().optional(),
  matchConfidence: z.coerce.number().min(0).max(1).optional().default(0.5),
  quantity: z.coerce.number().positive().catch(1),
  unitCode: z.string().optional().default('PCS'),
  unitPrice: z.coerce.number().min(0).optional().default(0),
  lineTotal: z.coerce.number().min(0).optional().default(0),
  categoryGuess: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
});

const aiRawResponseSchema = z.object({
  vendorName: z.string().nullable().optional(),
  billNumber: z.string().nullable().optional(),
  billDate: z.string().nullable().optional(),
  currency: z.string().optional().default('INR'),
  totalAmount: z.coerce.number().min(0).nullable().optional(),
  billType: z.enum(['STOCK_IN', 'STOCK_OUT']).optional().default('STOCK_IN'),
  suggestedRecipeName: z.string().nullable().optional(),
  suggestedMenuItemId: z.string().nullable().optional(),
  summary: z.string().optional().default('Extracted line items from bill photo.'),
  items: z.array(aiRawItemSchema).default([]),
  warnings: z.array(z.string()).optional().default([]),
});

const UNIT_ALIASES: Record<string, string> = {
  g: 'G',
  gm: 'G',
  gms: 'G',
  gram: 'G',
  grams: 'G',
  kg: 'KG',
  kgs: 'KG',
  kilo: 'KG',
  kilogram: 'KG',
  kilograms: 'KG',
  ml: 'ML',
  millilitre: 'ML',
  milliliter: 'ML',
  millilitres: 'ML',
  milliliters: 'ML',
  l: 'L',
  lt: 'L',
  ltr: 'L',
  ltrs: 'L',
  litre: 'L',
  liter: 'L',
  litres: 'L',
  liters: 'L',
  pc: 'PCS',
  pcs: 'PCS',
  piece: 'PCS',
  pieces: 'PCS',
  no: 'PCS',
  nos: 'PCS',
  unit: 'PCS',
  units: 'PCS',
  pkt: 'PCS',
  pack: 'PCS',
  packet: 'PCS',
  bottle: 'PCS',
  btl: 'PCS',
  box: 'PCS',
  can: 'PCS',
  bunch: 'PCS',
  dz: 'DOZEN',
  doz: 'DOZEN',
  dozen: 'DOZEN',
  dzn: 'DOZEN',
};

const STOP_WORDS = new Set(['fresh', 'organic', 'raw', 'premium', 'grade', 'a', 'the', 'of', 'and', 'pack', 'pkt', 'loose', 'brand', 'pure', 'local', 'deshi', 'desi']);

export function normalizeProductText(text: string): string {
  return text
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeProduct(text: string): string[] {
  return normalizeProductText(text)
    .split(' ')
    .filter((t) => t.length > 1 && !STOP_WORDS.has(t));
}

/** Deterministic unit matcher handling common receipt abbreviations (gm, kgs, ltr, nos, etc.). */
export function matchUnitCode(rawUnit: string | null | undefined, uoms: UomLite[]): UomLite | null {
  if (!uoms.length) return null;
  const cleaned = (rawUnit ?? '').trim().toLowerCase().replace(/[^a-z]/g, '');
  if (cleaned) {
    const exact = uoms.find((u) => u.code.toLowerCase() === cleaned || u.name.toLowerCase() === cleaned);
    if (exact) return exact;
    const alias = UNIT_ALIASES[cleaned];
    if (alias) {
      const mapped = uoms.find((u) => u.code.toUpperCase() === alias);
      if (mapped) return mapped;
    }
  }
  return uoms.find((u) => u.code.toUpperCase() === 'PCS') ?? uoms.find((u) => u.code.toUpperCase() === 'G') ?? uoms[0];
}

/** Fuzzy catalog matcher combining exact/substring and token overlap scores. */
export function matchInventoryItem(
  rawName: string,
  catalog: CatalogItemLite[],
): { item: CatalogItemLite | null; confidence: number } {
  const normRaw = normalizeProductText(rawName);
  if (!normRaw || !catalog.length) return { item: null, confidence: 0 };

  const rawTokens = new Set(tokenizeProduct(rawName));
  let best: CatalogItemLite | null = null;
  let bestScore = 0;

  for (const item of catalog) {
    const normItem = normalizeProductText(item.name);
    if (!normItem) continue;
    if (normRaw === normItem || rawName.trim().toLowerCase() === item.sku.toLowerCase()) {
      return { item, confidence: 0.99 };
    }
    let score = 0;
    if (normRaw.includes(normItem) || normItem.includes(normRaw)) {
      const shorter = Math.min(normRaw.length, normItem.length);
      const longer = Math.max(normRaw.length, normItem.length);
      score = Math.max(score, 0.72 + (shorter / Math.max(longer, 1)) * 0.2);
    }
    const itemTokens = tokenizeProduct(item.name);
    if (itemTokens.length > 0 && rawTokens.size > 0) {
      let overlap = 0;
      for (const tok of itemTokens) {
        if (rawTokens.has(tok)) {
          overlap += 1;
        } else {
          for (const rt of rawTokens) {
            if (rt.length >= 3 && tok.length >= 3 && (rt.startsWith(tok) || tok.startsWith(rt))) {
              overlap += 0.7;
              break;
            }
          }
        }
      }
      const precision = overlap / rawTokens.size;
      const recall = overlap / itemTokens.length;
      const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
      score = Math.max(score, f1 * 0.92);
    }
    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }

  if (best && bestScore >= 0.48) {
    return { item: best, confidence: Number(Math.min(0.99, bestScore).toFixed(2)) };
  }
  return { item: null, confidence: Number(bestScore.toFixed(2)) };
}

/** Extract JSON object defensively from model text (handles markdown code fences if present). */
export function parseAiJsonText(rawText: string): unknown {
  const trimmed = rawText.trim();
  if (!trimmed) throw new Error('AI returned an empty response');
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) return JSON.parse(fenced[1].trim());
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start !== -1 && end > start) return JSON.parse(trimmed.slice(start, end + 1));
    throw new Error('Could not parse structured JSON from AI response');
  }
}

/** Convert unit price entered in `fromUnit` into cost per item base unit. */
export function computeUnitCostInBase(
  unitPriceInEnteredUnit: number,
  fromUnit: { kind: string; factorToBase: number },
  itemBaseUnit: { kind: string; factorToBase: number },
): number {
  if (!(unitPriceInEnteredUnit > 0)) return 0;
  if (fromUnit.kind !== itemBaseUnit.kind) return round4(unitPriceInEnteredUnit);
  const ratio = Number(fromUnit.factorToBase) / Math.max(Number(itemBaseUnit.factorToBase), 0.000001);
  if (!(ratio > 0)) return 0;
  return Number((unitPriceInEnteredUnit / ratio).toFixed(6));
}

const RESPONSE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    vendorName: { type: ['string', 'null'] },
    billNumber: { type: ['string', 'null'] },
    billDate: { type: ['string', 'null'] },
    currency: { type: 'string' },
    totalAmount: { type: ['number', 'null'] },
    billType: { type: 'string', enum: ['STOCK_IN', 'STOCK_OUT'] },
    suggestedRecipeName: { type: ['string', 'null'] },
    suggestedMenuItemId: { type: ['string', 'null'] },
    summary: { type: 'string' },
    warnings: { type: 'array', items: { type: 'string' } },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          rawName: { type: 'string' },
          matchedInventoryItemId: { type: ['string', 'null'] },
          matchConfidence: { type: 'number' },
          quantity: { type: 'number' },
          unitCode: { type: 'string' },
          unitPrice: { type: 'number' },
          lineTotal: { type: 'number' },
          categoryGuess: { type: ['string', 'null'] },
          notes: { type: ['string', 'null'] },
        },
        required: ['rawName', 'quantity', 'unitCode', 'unitPrice', 'lineTotal'],
      },
    },
  },
  required: ['billType', 'summary', 'items'],
};

@Injectable()
export class BillScanAiService {
  private readonly logger = new Logger(BillScanAiService.name);

  getModel(): string {
    return process.env.GEMINI_MODEL?.trim() || 'gemini-3.6-flash';
  }

  isConfigured(): boolean {
    return Boolean(process.env.GEMINI_API_KEY?.trim());
  }

  getStatus() {
    return {
      configured: this.isConfigured(),
      provider: 'gemini',
      model: this.getModel(),
    };
  }

  async analyzeBillImage(params: {
    buffer: Buffer;
    mimeType: string;
    catalogItems: CatalogItemLite[];
    uoms: UomLite[];
    menuItems: MenuItemLite[];
  }): Promise<AnalyzedBillResult> {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      throw new Error('GEMINI_API_KEY is not configured');
    }

    const model = this.getModel();
    const catalogContext = params.catalogItems.slice(0, 200).map((i) => ({
      id: i.id,
      name: i.name,
      sku: i.sku,
      baseUnit: i.baseUnitCode,
    }));
    const uomCodes = params.uoms.map((u) => u.code);
    const menuContext = params.menuItems.slice(0, 120).map((m) => ({
      id: m.id,
      name: m.name,
      hasRecipe: Boolean(m.recipeId),
    }));

    const prompt = [
      'You are an AI culinary and restaurant inventory agent analyzing a bill/receipt photo taken by a chef.',
      'Extract every food ingredient or kitchen supply line item visible on the bill.',
      'Ignore subtotals, GST/taxes, discounts, delivery fees, round-offs, tips, and non-item footer lines.',
      'Determine whether this bill is:',
      '- STOCK_IN: a supplier/grocery/market purchase bill (ingredients bought for the kitchen).',
      '- STOCK_OUT: a prep/customer/order bill representing prepared dishes consumed.',
      'For each product line item:',
      '- rawName: concise, cleaned product name as printed on the bill.',
      '- matchedInventoryItemId: exact id from the inventory catalog below if it represents the same ingredient (match abbreviations/brands like "Amul Butter" -> "Butter", "Fresh Tom" -> "Tomato", "Pnr" -> "Paneer", "Ref Oil" -> "Sunflower Oil"), otherwise null.',
      '- matchConfidence: number from 0 to 1.',
      '- quantity: numeric quantity (e.g. 2.5).',
      `- unitCode: closest unit code from [${uomCodes.join(', ')}] (convert aliases like gm->G, kg->KG, ltr->L, nos/pkt->PCS).`,
      '- unitPrice: price per single unitCode (if only line total is shown, compute lineTotal / quantity).',
      '- lineTotal: total amount for that line.',
      '- categoryGuess: short category guess (e.g., Vegetables, Dairy, Spices & Condiments, Meat & Poultry, Staples & Grains).',
      '- Also propose suggestedRecipeName (a likely dish/recipe name based on these ingredients if apparent, or null) and suggestedMenuItemId from the menu list if one clearly matches.',
      `Inventory catalog: ${JSON.stringify(catalogContext)}`,
      `Menu items: ${JSON.stringify(menuContext)}`,
    ].join('\n');

    const base64Data = params.buffer.toString('base64');
    const url = 'https://generativelanguage.googleapis.com/v1beta/interactions';
    const candidateModels = Array.from(new Set([model, 'gemini-3.6-flash', 'gemini-3.5-flash-lite']));

    let payload: any = null;
    let usedModel = model;
    let lastErrorStatus = 0;

    for (const candidate of candidateModels) {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'x-goog-api-key': apiKey,
          'Content-Type': 'application/json',
          'Api-Revision': '2026-05-20',
        },
        body: JSON.stringify({
          model: candidate,
          input: [
            { type: 'text', text: prompt },
            {
              type: 'image',
              data: base64Data,
              mime_type: params.mimeType,
            },
          ],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: RESPONSE_JSON_SCHEMA,
          },
        }),
      });

      if (response.ok) {
        payload = (await response.json()) as any;
        usedModel = candidate;
        break;
      }

      lastErrorStatus = response.status;
      const errBody = await response.text().catch(() => '');
      this.logger.warn(`Gemini API (${candidate}) returned ${response.status}: ${errBody.slice(0, 300)}`);
      if (response.status !== 503 && response.status !== 429 && response.status !== 404) {
        throw new Error(`AI vision request failed (HTTP ${response.status})`);
      }
    }

    if (!payload) {
      throw new Error(`AI vision request failed (HTTP ${lastErrorStatus})`);
    }
    const outputText: string =
      payload?.output_text ??
      (Array.isArray(payload?.outputs)
        ? payload.outputs
            .filter((o: any) => typeof o?.text === 'string')
            .map((o: any) => o.text)
            .pop() ?? ''
        : '');

    const parsedJson = parseAiJsonText(outputText);
    const validated = aiRawResponseSchema.parse(parsedJson);

    const catalogById = new Map(params.catalogItems.map((i) => [i.id, i]));
    const menuById = new Map(params.menuItems.map((m) => [m.id, m]));

    const normalizedItems: AnalyzedBillItem[] = validated.items.map((raw) => {
      let matched = raw.matchedInventoryItemId ? catalogById.get(raw.matchedInventoryItemId) ?? null : null;
      let confidence = raw.matchConfidence;
      if (!matched) {
        const fuzzy = matchInventoryItem(raw.rawName, params.catalogItems);
        matched = fuzzy.item;
        confidence = fuzzy.confidence;
      }
      const matchedUnit = matchUnitCode(raw.unitCode, params.uoms);
      const quantity = raw.quantity > 0 ? raw.quantity : 1;
      const lineTotal = raw.lineTotal > 0 ? raw.lineTotal : round4(raw.unitPrice * quantity);
      const unitPrice = raw.unitPrice > 0 ? raw.unitPrice : quantity > 0 ? Number((lineTotal / quantity).toFixed(4)) : 0;

      return {
        rawName: raw.rawName.trim(),
        matchedInventoryItemId: matched?.id ?? null,
        matchedInventoryItemName: matched?.name ?? null,
        matchConfidence: matched ? Math.max(confidence, 0.5) : confidence,
        quantity: round4(quantity),
        unitId: matchedUnit?.id ?? null,
        unitCode: matchedUnit?.code ?? raw.unitCode.toUpperCase(),
        unitPrice,
        lineTotal: Number(lineTotal.toFixed(2)),
        categoryGuess: raw.categoryGuess ?? null,
        notes: raw.notes ?? null,
        isNewSuggested: !matched,
      };
    });

    const suggestedMenuItemId = validated.suggestedMenuItemId && menuById.has(validated.suggestedMenuItemId) ? validated.suggestedMenuItemId : null;

    return {
      isDemo: false,
      aiProvider: 'gemini',
      aiModel: usedModel,
      vendorName: validated.vendorName ?? null,
      billNumber: validated.billNumber ?? null,
      billDate: validated.billDate ?? null,
      currency: validated.currency || 'INR',
      totalAmount: validated.totalAmount ?? null,
      billType: validated.billType,
      suggestedRecipeName: validated.suggestedRecipeName ?? null,
      suggestedMenuItemId,
      summary: validated.summary || `Detected ${normalizedItems.length} ingredient lines from the bill photo.`,
      items: normalizedItems,
      warnings: validated.warnings ?? [],
    };
  }

  /** Builds a realistic sample extraction against the live catalog for demo testing when GEMINI_API_KEY is unset. */
  buildDemoExtraction(catalogItems: CatalogItemLite[], uoms: UomLite[], menuItems: MenuItemLite[]): AnalyzedBillResult {
    const sampleLines = [
      { rawName: 'Fresh Malai Paneer', quantity: 2, unitCode: 'KG', unitPrice: 430, categoryGuess: 'Dairy' },
      { rawName: 'Red Tomato (Hybrid)', quantity: 3, unitCode: 'KG', unitPrice: 48, categoryGuess: 'Vegetables' },
      { rawName: 'Amul Butter', quantity: 0.5, unitCode: 'KG', unitPrice: 560, categoryGuess: 'Dairy' },
      { rawName: 'Fresh Cream 250ml Pack', quantity: 1, unitCode: 'L', unitPrice: 280, categoryGuess: 'Dairy' },
      { rawName: 'Garam Masala Whole', quantity: 0.2, unitCode: 'KG', unitPrice: 660, categoryGuess: 'Spices & Condiments' },
      { rawName: 'Kasuri Methi (Dried)', quantity: 100, unitCode: 'G', unitPrice: 0.85, categoryGuess: 'Spices & Condiments' },
    ];

    const items: AnalyzedBillItem[] = sampleLines.map((line) => {
      const fuzzy = matchInventoryItem(line.rawName, catalogItems);
      const unit = matchUnitCode(line.unitCode, uoms);
      const lineTotal = Number((line.quantity * line.unitPrice).toFixed(2));
      return {
        rawName: line.rawName,
        matchedInventoryItemId: fuzzy.item?.id ?? null,
        matchedInventoryItemName: fuzzy.item?.name ?? null,
        matchConfidence: fuzzy.confidence,
        quantity: line.quantity,
        unitId: unit?.id ?? null,
        unitCode: unit?.code ?? line.unitCode,
        unitPrice: line.unitPrice,
        lineTotal,
        categoryGuess: line.categoryGuess,
        notes: null,
        isNewSuggested: !fuzzy.item,
      };
    });

    const suggestedMenu =
      menuItems.find((m) => /paneer/i.test(m.name) && !m.recipeId) ??
      menuItems.find((m) => !m.recipeId) ??
      menuItems[0] ??
      null;

    const totalAmount = Number(items.reduce((sum, i) => sum + i.lineTotal, 0).toFixed(2));

    return {
      isDemo: true,
      aiProvider: 'demo',
      aiModel: 'sample-bill-fixture',
      vendorName: 'FreshFarm & Nandini Market (Sample Bill)',
      billNumber: `BILL-DEMO-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}`,
      billDate: new Date().toISOString().slice(0, 10),
      currency: 'INR',
      totalAmount,
      billType: 'STOCK_IN',
      suggestedRecipeName: suggestedMenu ? `${suggestedMenu.name} — Chef Special` : 'Paneer Butter Masala — Chef Special',
      suggestedMenuItemId: suggestedMenu?.id ?? null,
      summary: `Sample extraction loaded (${items.length} products detected). Configure GEMINI_API_KEY in apps/api/.env for live AI vision scanning of real bill photos.`,
      items,
      warnings: ['Demo sample data is shown because GEMINI_API_KEY is not configured. Review or edit quantities before applying.'],
    };
  }
}
