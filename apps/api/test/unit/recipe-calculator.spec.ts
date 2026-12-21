import { computeRecipeVersionById, convertToItemBase, scaleRequirements, type RecipeComputation } from '../../src/modules/recipes/recipe-calculator';

const PANEER = { id: 'inv-paneer', name: 'Paneer', baseUnit: { code: 'G' }, costPerBaseUnit: 0.42 };
const CREAM = { id: 'inv-cream', name: 'Cream', baseUnit: { code: 'ML' }, costPerBaseUnit: 0.28 };

function fakeClient(versionById: Record<string, any>) {
  return {
    recipeVersion: {
      findUnique: async ({ where }: any) => versionById[where.id] ?? null,
    },
  };
}

describe('recipe calculator', () => {
  it('computes per-serving requirements, wastage and cost for a simple recipe', async () => {
    const client = fakeClient({
      v1: {
        id: 'v1',
        recipeId: 'r1',
        version: 1,
        yieldQty: 2,
        recipe: { id: 'r1', name: 'Paneer Dish', menuItemId: 'mi1' },
        ingredients: [
          { inventoryItemId: PANEER.id, inventoryItem: PANEER, quantityBase: 300, wastagePercent: 10, subRecipeId: null, subRecipe: null },
          { inventoryItemId: CREAM.id, inventoryItem: CREAM, quantityBase: 100, wastagePercent: 0, subRecipeId: null, subRecipe: null },
          // same ingredient twice must merge
          { inventoryItemId: CREAM.id, inventoryItem: CREAM, quantityBase: 50, wastagePercent: 0, subRecipeId: null, subRecipe: null },
        ],
      },
    });
    const comp = (await computeRecipeVersionById(client, 'v1'))!;
    expect(comp).not.toBeNull();
    // Paneer: 300 * 1.10 = 330 for 2 servings -> 165 per serving
    // Cream: 150 for 2 servings -> 75 per serving (merged)
    expect(comp.requirements).toEqual([
      { inventoryItemId: PANEER.id, quantity: 165 },
      { inventoryItemId: CREAM.id, quantity: 75 },
    ]);
    // total cost = 330*0.42 + 150*0.28 = 138.6 + 42 = 180.6
    expect(comp.totalCost).toBe(180.6);
    expect(comp.costPerServing).toBe(90.3);
    expect(comp.details).toHaveLength(2);
    expect(comp.details[0].cost).toBe(138.6);

    const scaled = scaleRequirements(comp, 3);
    expect(scaled).toEqual([
      { inventoryItemId: PANEER.id, quantity: 495 },
      { inventoryItemId: CREAM.id, quantity: 225 },
    ]);
  });

  it('expands sub-recipes and merges overlapping ingredients', async () => {
    const client = fakeClient({
      base: {
        id: 'base',
        recipeId: 'r-base',
        version: 2,
        yieldQty: 1,
        recipe: { id: 'r-base', name: 'Gravy Base', menuItemId: null },
        ingredients: [
          { inventoryItemId: PANEER.id, inventoryItem: PANEER, quantityBase: 100, wastagePercent: 0 },
          { inventoryItemId: CREAM.id, inventoryItem: CREAM, quantityBase: 50, wastagePercent: 0 },
        ],
      },
      main: {
        id: 'main',
        recipeId: 'r-main',
        version: 1,
        yieldQty: 2,
        recipe: { id: 'r-main', name: 'Main', menuItemId: 'mi1' },
        ingredients: [
          { inventoryItemId: null, inventoryItem: null, quantityBase: 1.5, wastagePercent: 0, subRecipeId: 'r-base', subRecipe: { id: 'r-base', name: 'Gravy Base', currentVersionId: 'base', isActive: true } },
          { inventoryItemId: CREAM.id, inventoryItem: CREAM, quantityBase: 40, wastagePercent: 0 },
        ],
      },
    });
    const comp = (await computeRecipeVersionById(client, 'main'))!;
    // Sub-recipe: 1.5 servings of base -> paneer 150, cream 75; plus direct cream 40 = 115, for yield 2
    // Per serving: paneer 75, cream 57.5
    expect(comp.requirements).toEqual([
      { inventoryItemId: PANEER.id, quantity: 75 },
      { inventoryItemId: CREAM.id, quantity: 57.5 },
    ]);
    // total cost = 150*0.42 + 115*0.28 = 63 + 32.2 = 95.2
    expect(comp.totalCost).toBe(95.2);
    expect(comp.costPerServing).toBe(47.6);
  });

  it('is safe against cyclic sub-recipe references', async () => {
    const selfRef = {
      id: 'loop',
      recipeId: 'r-loop',
      version: 1,
      yieldQty: 1,
      recipe: { id: 'r-loop', name: 'Loop', menuItemId: null },
      ingredients: [
        { inventoryItemId: PANEER.id, inventoryItem: PANEER, quantityBase: 10, wastagePercent: 0 },
        { inventoryItemId: null, inventoryItem: null, quantityBase: 1, wastagePercent: 0, subRecipeId: 'r-loop', subRecipe: { id: 'r-loop', name: 'Loop', currentVersionId: 'loop', isActive: true } },
      ],
    };
    const comp = (await computeRecipeVersionById(fakeClient({ loop: selfRef }), 'loop'))!;
    expect(comp.requirements).toEqual([{ inventoryItemId: PANEER.id, quantity: 10 }]);
  });

  it('returns null for a missing version and handles zero-yield safely', async () => {
    expect(await computeRecipeVersionById(fakeClient({}), 'nope')).toBeNull();
    const comp = (await computeRecipeVersionById(
      fakeClient({
        v: {
          id: 'v',
          recipeId: 'r',
          version: 1,
          yieldQty: 0,
          recipe: { id: 'r', name: 'R', menuItemId: null },
          ingredients: [{ inventoryItemId: PANEER.id, inventoryItem: PANEER, quantityBase: 50, wastagePercent: 0 }],
        },
      }),
      'v',
    )) as RecipeComputation;
    expect(comp.yieldQty).toBe(1);
    expect(comp.requirements).toEqual([{ inventoryItemId: PANEER.id, quantity: 50 }]);
  });

  it('converts quantities between compatible units only', () => {
    const kg = { kind: 'WEIGHT', factorToBase: 1000 };
    const g = { kind: 'WEIGHT', factorToBase: 1 };
    const ml = { kind: 'VOLUME', factorToBase: 1 };
    expect(convertToItemBase(1.5, kg, g)).toBe(1500);
    expect(convertToItemBase(500, g, kg)).toBe(0.5);
    expect(() => convertToItemBase(1, kg, ml)).toThrow(/Incompatible units/);
  });
});
