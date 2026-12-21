import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthContext, AuthzService } from '../../common/auth/auth-context';
import { AuditService } from '../../common/audit/audit.service';
import { badRequest, conflict, notFound } from '../../common/errors';
import { parse } from '../../common/zod';
import { recipeSchema } from '@roms/validation';
import { computeRecipeVersionById, convertToItemBase } from './recipe-calculator';

@Injectable()
export class RecipesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthzService,
    private readonly audit: AuditService,
  ) {}

  async list(ctx: AuthContext, query: Record<string, any>) {
    this.authz.requirePermission(ctx, 'recipes:read');
    const search = String(query.search ?? '').trim();
    const recipes = await this.prisma.recipe.findMany({
      where: {
        organizationId: ctx.organizationId,
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                { menuItem: { name: { contains: search, mode: 'insensitive' } } },
              ],
            }
          : {}),
      },
      include: {
        menuItem: { select: { id: true, name: true, basePrice: true, category: { select: { id: true, name: true } } } },
        currentVersion: { select: { id: true, version: true, yieldQty: true, yieldUnit: true, totalCost: true, costPerServing: true, effectiveFrom: true, _count: { select: { ingredients: true } } } },
        _count: { select: { versions: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });
    return recipes;
  }

  async get(ctx: AuthContext, id: string) {
    this.authz.requirePermission(ctx, 'recipes:read');
    const recipe = await this.prisma.recipe.findFirst({
      where: { id, organizationId: ctx.organizationId },
      include: {
        menuItem: { select: { id: true, name: true, basePrice: true, category: { select: { id: true, name: true } } } },
        currentVersion: { include: this.versionInclude() },
        versions: { orderBy: { version: 'desc' }, include: { _count: { select: { ingredients: true } } } },
      },
    });
    if (!recipe) notFound('Recipe not found');
    const computed = recipe.currentVersionId ? await computeRecipeVersionById(this.prisma, recipe.currentVersionId) : null;
    return { ...recipe, computed };
  }

  async byMenuItem(ctx: AuthContext, menuItemId: string) {
    this.authz.requirePermission(ctx, 'recipes:read');
    const recipe = await this.prisma.recipe.findFirst({
      where: { menuItemId, organizationId: ctx.organizationId },
      include: {
        menuItem: { select: { id: true, name: true, basePrice: true } },
        currentVersion: { include: this.versionInclude() },
      },
    });
    if (!recipe) notFound('No recipe exists for this menu item');
    const computed = recipe.currentVersionId ? await computeRecipeVersionById(this.prisma, recipe.currentVersionId) : null;
    return { ...recipe, computed };
  }

  private versionInclude() {
    return {
      ingredients: {
        orderBy: { sortOrder: 'asc' as const },
        include: {
          inventoryItem: { include: { baseUnit: { select: { id: true, code: true, name: true, factorToBase: true, kind: true } } } },
          unit: { select: { id: true, code: true, name: true, factorToBase: true, kind: true } },
          subRecipe: { select: { id: true, name: true, currentVersionId: true, menuItem: { select: { id: true, name: true } } } },
        },
      },
    };
  }

  private async prepareIngredients(client: any, organizationId: string, ingredients: any[], recipeIdForCycleCheck: string | null) {
    const itemIds = ingredients.map((i) => i.inventoryItemId).filter(Boolean);
    const unitIds = ingredients.map((i) => i.unitId).filter(Boolean);
    const subIds = ingredients.map((i) => i.subRecipeId).filter(Boolean);
    const [items, units, subs] = await Promise.all([
      client.inventoryItem.findMany({ where: { id: { in: itemIds }, organizationId }, include: { baseUnit: true } }),
      client.unitOfMeasure.findMany({ where: { id: { in: unitIds }, organizationId } }),
      client.recipe.findMany({ where: { id: { in: subIds }, organizationId }, include: { currentVersion: { include: { ingredients: true } } } }),
    ]);
    const itemMap = new Map<string, any>(items.map((i: any) => [i.id, i]));
    const unitMap = new Map<string, any>(units.map((u: any) => [u.id, u]));
    const subMap = new Map<string, any>(subs.map((s: any) => [s.id, s]));

    if (recipeIdForCycleCheck) {
      for (const sub of subs) {
        if (await this.reachesRecipe(client, sub.id, recipeIdForCycleCheck)) {
          badRequest(`Sub-recipe "${sub.name}" would create a circular recipe reference`, 'RECIPE_CYCLE');
        }
      }
    }

    const rows = ingredients.map((ing, idx) => {
      const hasItem = !!ing.inventoryItemId;
      const hasSub = !!ing.subRecipeId;
      if (hasItem === hasSub) badRequest(`Ingredient ${idx + 1}: choose either an inventory item or a sub-recipe`, 'INVALID_INGREDIENT');
      if (hasItem) {
        const item = itemMap.get(ing.inventoryItemId);
        if (!item) badRequest(`Ingredient ${idx + 1}: inventory item not found`, 'INVENTORY_ITEM_NOT_FOUND');
        const unit = ing.unitId ? unitMap.get(ing.unitId) : null;
        if (!unit) badRequest(`Ingredient ${idx + 1}: unit of measure is required`, 'UNIT_REQUIRED');
        try {
          const quantityBase = convertToItemBase(Number(ing.quantity), unit as any, item.baseUnit as any);
          return {
            inventoryItemId: item.id,
            subRecipeId: null,
            quantityBase,
            enteredQuantity: Number(ing.quantity),
            unitId: unit.id,
            wastagePercent: Number(ing.wastagePercent ?? 0),
            notes: ing.notes ?? null,
            sortOrder: idx,
          };
        } catch (err) {
          badRequest(`Ingredient ${idx + 1}: ${(err as Error).message}`, 'UNIT_MISMATCH');
        }
      }
      const sub = subMap.get(ing.subRecipeId);
      if (!sub) badRequest(`Ingredient ${idx + 1}: sub-recipe not found`, 'SUB_RECIPE_NOT_FOUND');
      if (!sub.currentVersionId) badRequest(`Sub-recipe "${sub.name}" has no active version`, 'SUB_RECIPE_INACTIVE');
      return {
        inventoryItemId: null,
        subRecipeId: sub.id,
        quantityBase: Number(ing.quantity), // servings of the sub-recipe
        enteredQuantity: Number(ing.quantity),
        unitId: null,
        wastagePercent: Number(ing.wastagePercent ?? 0),
        notes: ing.notes ?? null,
        sortOrder: idx,
      };
    });
    return rows;
  }

  /** True if targetRecipeId is reachable from startRecipeId via sub-recipe references. */
  private async reachesRecipe(client: any, startRecipeId: string, targetRecipeId: string): Promise<boolean> {
    const seen = new Set<string>();
    let frontier = [startRecipeId];
    while (frontier.length) {
      const current = frontier.shift() as string;
      if (current === targetRecipeId) return true;
      if (seen.has(current)) continue;
      seen.add(current);
      const recipe = await client.recipe.findUnique({
        where: { id: current },
        include: { currentVersion: { include: { ingredients: { select: { subRecipeId: true } } } } },
      });
      const subs: string[] = (recipe?.currentVersion?.ingredients ?? []).map((i: any) => i.subRecipeId).filter(Boolean);
      frontier.push(...subs);
    }
    return false;
  }

  async create(ctx: AuthContext, input: unknown) {
    this.authz.requirePermission(ctx, 'recipes:manage');
    const dto = parse(recipeSchema, input);
    const menuItem = await this.prisma.menuItem.findFirst({ where: { id: dto.menuItemId, organizationId: ctx.organizationId } });
    if (!menuItem) badRequest('Menu item not found', 'MENU_ITEM_NOT_FOUND');
    const existing = await this.prisma.recipe.findUnique({ where: { menuItemId: dto.menuItemId } });
    if (existing) conflict('A recipe already exists for this menu item. Create a new version instead.', 'RECIPE_EXISTS');

    const recipeId = crypto.randomUUID();
    const ingredients = await this.prepareIngredients(this.prisma, ctx.organizationId, dto.ingredients as any[], null);

    const result = await this.prisma.$transaction(async (tx) => {
      const recipe = await tx.recipe.create({
        data: {
          id: recipeId,
          organizationId: ctx.organizationId,
          menuItemId: dto.menuItemId,
          name: dto.name,
          description: dto.instructions ?? null,
        },
      });
      const version = await tx.recipeVersion.create({
        data: {
          organizationId: ctx.organizationId,
          recipeId: recipe.id,
          version: 1,
          status: 'ACTIVE',
          yieldQty: dto.yieldQty,
          yieldUnit: dto.yieldUnit ?? null,
          portionSize: dto.portionSize ?? null,
          instructions: dto.instructions ?? null,
          createdByUserId: ctx.userId,
          ingredients: { create: ingredients },
        },
      });
      const computed = await computeRecipeVersionById(tx, version.id);
      await tx.recipeVersion.update({
        where: { id: version.id },
        data: { totalCost: computed?.totalCost ?? 0, costPerServing: computed?.costPerServing ?? 0 },
      });
      const updated = await tx.recipe.update({ where: { id: recipe.id }, data: { currentVersionId: version.id } });
      await this.audit.log(
        {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: 'recipe.created',
          entityType: 'RECIPE',
          entityId: recipe.id,
          after: { menuItemId: dto.menuItemId, name: dto.name, version: 1, costPerServing: computed?.costPerServing },
        },
        tx,
      );
      return { recipe: updated, versionId: version.id, computed };
    });
    return this.get(ctx, result.recipe.id);
  }

  async createVersion(ctx: AuthContext, recipeId: string, input: unknown) {
    this.authz.requirePermission(ctx, 'recipes:manage');
    const dto = parse(recipeSchema, input);
    const recipe = await this.prisma.recipe.findFirst({
      where: { id: recipeId, organizationId: ctx.organizationId },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    if (!recipe) notFound('Recipe not found');
    if (recipe.menuItemId !== dto.menuItemId) badRequest('Menu item of a recipe cannot be changed', 'MENU_ITEM_IMMUTABLE');
    const ingredients = await this.prepareIngredients(this.prisma, ctx.organizationId, dto.ingredients as any[], recipe.id);
    const nextVersion = (recipe.versions[0]?.version ?? 0) + 1;

    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      await tx.recipeVersion.updateMany({
        where: { recipeId: recipe.id, status: 'ACTIVE' },
        data: { status: 'ARCHIVED', effectiveTo: now },
      });
      const version = await tx.recipeVersion.create({
        data: {
          organizationId: ctx.organizationId,
          recipeId: recipe.id,
          version: nextVersion,
          status: 'ACTIVE',
          yieldQty: dto.yieldQty,
          yieldUnit: dto.yieldUnit ?? null,
          portionSize: dto.portionSize ?? null,
          instructions: dto.instructions ?? null,
          createdByUserId: ctx.userId,
          ingredients: { create: ingredients },
        },
      });
      const computed = await computeRecipeVersionById(tx, version.id);
      await tx.recipeVersion.update({
        where: { id: version.id },
        data: { totalCost: computed?.totalCost ?? 0, costPerServing: computed?.costPerServing ?? 0 },
      });
      await tx.recipe.update({ where: { id: recipe.id }, data: { name: dto.name, description: dto.instructions ?? null, currentVersionId: version.id } });
      await this.audit.log(
        {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: 'recipe.version_created',
          entityType: 'RECIPE',
          entityId: recipe.id,
          before: { version: recipe.currentVersionId ? nextVersion - 1 : null },
          after: { version: nextVersion, costPerServing: computed?.costPerServing },
        },
        tx,
      );
    });
    return this.get(ctx, recipe.id);
  }
}

export type RecipeDb = Prisma.TransactionClient;
