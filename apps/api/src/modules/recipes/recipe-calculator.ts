import { round2, round4 } from '../../common/dates';

export interface RecipeRequirement {
  inventoryItemId: string;
  /** Required quantity in the inventory item's base unit, per ONE serving of the menu item */
  quantity: number;
}

export interface RecipeComputation {
  recipeId: string;
  recipeVersionId: string;
  version: number;
  recipeName: string;
  yieldQty: number;
  /** Cost of the whole recipe yield */
  totalCost: number;
  /** Cost for one serving (totalCost / yieldQty) */
  costPerServing: number;
  /** Ingredient quantities needed for ONE serving (sub-recipes expanded, wastage included, deduplicated) */
  requirements: RecipeRequirement[];
  details: { inventoryItemId: string; name: string; unit: string; quantity: number; cost: number }[];
}

/**
 * Computes ingredient requirements and cost for a specific recipe version, expanding
 * sub-recipes recursively. `quantityBase` on an inventory ingredient is in that item's
 * base unit for the whole recipe yield; for a sub-recipe it is servings of the sub-recipe.
 */
export async function computeRecipeVersionById(client: any, versionId: string, visited: Set<string> = new Set(), depth = 0): Promise<RecipeComputation | null> {
  const version = await client.recipeVersion.findUnique({
    where: { id: versionId },
    include: {
      recipe: { select: { id: true, name: true, menuItemId: true } },
      ingredients: {
        orderBy: { sortOrder: 'asc' },
        include: {
          inventoryItem: { include: { baseUnit: true } },
          subRecipe: { select: { id: true, name: true, currentVersionId: true, isActive: true } },
        },
      },
    },
  });
  if (!version) return null;
  const yieldQty = Number(version.yieldQty) > 0 ? Number(version.yieldQty) : 1;
  const base: RecipeComputation = {
    recipeId: version.recipeId,
    recipeVersionId: version.id,
    version: version.version,
    recipeName: version.recipe.name,
    yieldQty,
    totalCost: 0,
    costPerServing: 0,
    requirements: [],
    details: [],
  };
  if (visited.has(version.recipeId) || depth > 5) return base;
  const nextVisited = new Set(visited);
  nextVisited.add(version.recipeId);

  const reqMap = new Map<string, number>();
  const detailMap = new Map<string, { inventoryItemId: string; name: string; unit: string; quantity: number; cost: number }>();
  let totalCost = 0;

  for (const ing of version.ingredients) {
    const wasteFactor = 1 + Number(ing.wastagePercent || 0) / 100;
    if (ing.inventoryItemId && ing.inventoryItem) {
      const qtyWholeYield = Number(ing.quantityBase) * wasteFactor;
      const unitCost = Number(ing.inventoryItem.costPerBaseUnit);
      const cost = qtyWholeYield * unitCost;
      totalCost += cost;
      reqMap.set(ing.inventoryItemId, (reqMap.get(ing.inventoryItemId) ?? 0) + qtyWholeYield / yieldQty);
      const key = ing.inventoryItemId;
      const prev = detailMap.get(key);
      if (prev) {
        prev.quantity += qtyWholeYield;
        prev.cost += cost;
      } else {
        detailMap.set(key, {
          inventoryItemId: key,
          name: ing.inventoryItem.name,
          unit: ing.inventoryItem.baseUnit?.code ?? '',
          quantity: qtyWholeYield,
          cost,
        });
      }
    } else if (ing.subRecipeId && ing.subRecipe?.isActive && ing.subRecipe.currentVersionId) {
      const sub = await computeRecipeVersionById(client, ing.subRecipe.currentVersionId, nextVisited, depth + 1);
      if (sub) {
        const servingsWholeYield = Number(ing.quantityBase) * wasteFactor; // servings of sub-recipe for whole yield
        totalCost += servingsWholeYield * sub.costPerServing;
        for (const r of sub.requirements) {
          reqMap.set(r.inventoryItemId, (reqMap.get(r.inventoryItemId) ?? 0) + (r.quantity * servingsWholeYield) / yieldQty);
        }
        for (const d of sub.details) {
          const qty = (d.quantity * servingsWholeYield) / yieldQty;
          const cost = (d.cost * servingsWholeYield) / yieldQty;
          const prev = detailMap.get(d.inventoryItemId);
          if (prev) {
            prev.quantity += qty;
            prev.cost += cost;
          } else {
            detailMap.set(d.inventoryItemId, { inventoryItemId: d.inventoryItemId, name: d.name, unit: d.unit, quantity: qty, cost });
          }
        }
      }
    }
  }

  const requirements: RecipeRequirement[] = Array.from(reqMap.entries())
    .map(([inventoryItemId, quantity]) => ({ inventoryItemId, quantity: round4(quantity) }))
    .filter((r) => r.quantity > 0);
  const details = Array.from(detailMap.values()).map((d) => ({ ...d, quantity: round4(d.quantity), cost: round4(d.cost) }));

  return {
    ...base,
    totalCost: round2(totalCost),
    costPerServing: round4(totalCost / yieldQty),
    requirements,
    details,
  };
}

/** Resolve the active recipe version for a menu item and compute its requirements. */
export async function computeActiveRecipeForMenuItem(client: any, menuItemId: string): Promise<RecipeComputation | null> {
  const recipe = await client.recipe.findFirst({
    where: { menuItemId, isActive: true, currentVersionId: { not: null } },
    select: { id: true, currentVersionId: true },
  });
  if (!recipe?.currentVersionId) return null;
  return computeRecipeVersionById(client, recipe.currentVersionId);
}

/** Multiply per-serving requirements by an ordered quantity. */
export function scaleRequirements(computation: RecipeComputation, quantity: number): RecipeRequirement[] {
  return computation.requirements.map((r) => ({ inventoryItemId: r.inventoryItemId, quantity: round4(r.quantity * quantity) })).filter((r) => r.quantity > 0);
}

/** Convert a quantity expressed in `fromUnit` into the inventory item's base unit. */
export function convertToItemBase(quantity: number, fromUnit: { kind: string; factorToBase: number | string }, itemBaseUnit: { kind: string; factorToBase: number | string }): number {
  if (fromUnit.kind !== itemBaseUnit.kind) {
    throw new Error(`Incompatible units: ${fromUnit.kind} cannot be converted to ${itemBaseUnit.kind}`);
  }
  return round4((quantity * Number(fromUnit.factorToBase)) / Number(itemBaseUnit.factorToBase));
}
