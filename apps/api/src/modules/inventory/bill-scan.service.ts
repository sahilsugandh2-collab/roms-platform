import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { billScanApplySchema } from '@roms/validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthContext, AuthzService } from '../../common/auth/auth-context';
import { AuditService } from '../../common/audit/audit.service';
import { StorageService } from '../../common/storage/storage.service';
import { badRequest, conflict, notFound } from '../../common/errors';
import { parse } from '../../common/zod';
import { round2, round4 } from '../../common/dates';
import { computeRecipeVersionById, convertToItemBase } from '../recipes/recipe-calculator';
import { StockLedgerService } from './stock-ledger.service';
import { BillScanAiService, computeUnitCostInBase, type CatalogItemLite, type MenuItemLite, type UomLite } from './bill-scan-ai.service';

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

@Injectable()
export class BillScanService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthzService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly ledger: StockLedgerService,
    private readonly ai: BillScanAiService,
  ) {}

  private canApplyBillScan(ctx: AuthContext, outletId?: string | null): boolean {
    return (
      this.authz.hasPermission(ctx, 'inventory:bill_scan', outletId) ||
      (this.authz.hasPermission(ctx, 'inventory:adjust', outletId) &&
        this.authz.hasPermission(ctx, 'recipes:manage', outletId))
    );
  }

  private requireApplyBillScan(ctx: AuthContext, outletId: string): void {
    if (!this.canApplyBillScan(ctx, outletId)) {
      this.authz.requirePermission(
        ctx,
        'inventory:bill_scan',
        outletId,
        'Missing permission to apply scanned bill updates (requires inventory:bill_scan, or both inventory:adjust and recipes:manage)',
      );
    }
  }

  status(ctx: AuthContext) {
    this.authz.requirePermission(ctx, 'inventory:read');
    return {
      ...this.ai.getStatus(),
      canApply: this.canApplyBillScan(ctx),
    };
  }

  private async loadContextCatalog(organizationId: string): Promise<{
    catalogItems: CatalogItemLite[];
    uoms: UomLite[];
    menuItems: MenuItemLite[];
  }> {
    const [items, units, menus] = await Promise.all([
      this.prisma.inventoryItem.findMany({
        where: { organizationId, isActive: true },
        include: { baseUnit: { select: { id: true, code: true, kind: true } } },
        orderBy: { name: 'asc' },
      }),
      this.prisma.unitOfMeasure.findMany({
        where: { organizationId },
        orderBy: [{ kind: 'asc' }, { factorToBase: 'asc' }],
      }),
      this.prisma.menuItem.findMany({
        where: { organizationId, isActive: true },
        include: { recipe: { select: { id: true } } },
        orderBy: { name: 'asc' },
      }),
    ]);

    return {
      catalogItems: items.map((i) => ({
        id: i.id,
        sku: i.sku,
        name: i.name,
        categoryId: i.categoryId,
        baseUnitId: i.baseUnitId,
        baseUnitCode: i.baseUnit.code,
        baseUnitKind: i.baseUnit.kind,
        costPerBaseUnit: Number(i.costPerBaseUnit),
      })),
      uoms: units.map((u) => ({
        id: u.id,
        code: u.code,
        name: u.name,
        kind: u.kind,
        factorToBase: Number(u.factorToBase),
      })),
      menuItems: menus.map((m) => ({
        id: m.id,
        name: m.name,
        recipeId: m.recipe?.id ?? null,
      })),
    };
  }

  async demo(ctx: AuthContext) {
    this.authz.requirePermission(ctx, 'inventory:read');
    const catalog = await this.loadContextCatalog(ctx.organizationId);
    const extraction = this.ai.buildDemoExtraction(catalog.catalogItems, catalog.uoms, catalog.menuItems);
    return {
      imageUrl: null,
      fileName: null,
      ...extraction,
    };
  }

  async analyze(ctx: AuthContext, file: Express.Multer.File | undefined, useDemoFlag?: string) {
    this.authz.requirePermission(ctx, 'inventory:read');
    if (!file) {
      badRequest('Attach a bill photo in the "file" field', 'FILE_REQUIRED');
    }
    if (!ALLOWED_IMAGE_MIMES.has(file.mimetype)) {
      badRequest('Please upload a JPG, PNG, WEBP, or GIF image of the bill.', 'UNSUPPORTED_IMAGE_TYPE');
    }

    const saved = await this.storage.save(file.buffer, file.originalname, file.mimetype, 'bills');
    const catalog = await this.loadContextCatalog(ctx.organizationId);

    const wantsDemo = useDemoFlag === 'true' || useDemoFlag === '1';
    if (!this.ai.isConfigured()) {
      if (wantsDemo) {
        const extraction = this.ai.buildDemoExtraction(catalog.catalogItems, catalog.uoms, catalog.menuItems);
        return { imageUrl: saved.url, fileName: saved.originalName, ...extraction };
      }
      throw new ServiceUnavailableException({
        code: 'AI_NOT_CONFIGURED',
        message: 'AI vision is not configured on this server. Set GEMINI_API_KEY in apps/api/.env to analyze real bill photos, or try the sample bill demo.',
        details: { imageUrl: saved.url, provider: 'gemini', model: this.ai.getModel() },
      });
    }

    try {
      const extraction = await this.ai.analyzeBillImage({
        buffer: file.buffer,
        mimeType: file.mimetype,
        catalogItems: catalog.catalogItems,
        uoms: catalog.uoms,
        menuItems: catalog.menuItems,
      });
      return {
        imageUrl: saved.url,
        fileName: saved.originalName,
        ...extraction,
      };
    } catch (err) {
      throw new ServiceUnavailableException({
        code: 'AI_ANALYSIS_FAILED',
        message: `AI could not read the bill photo: ${(err as Error).message}`,
        details: { imageUrl: saved.url },
      });
    }
  }

  private generateSku(name: string, taken: Set<string>): string {
    const letters = name
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '')
      .slice(0, 4)
      .padEnd(3, 'X');
    let counter = 1;
    let candidate = `AI-${letters}-${String(counter).padStart(2, '0')}`;
    while (taken.has(candidate)) {
      counter += 1;
      candidate = `AI-${letters}-${String(counter).padStart(2, '0')}`;
    }
    taken.add(candidate);
    return candidate;
  }

  /**
   * Atomically creates any new inventory items, posts stock ledger movements for the bill,
   * optionally refreshes ingredient base-unit costs, and creates/versions the recipe.
   */
  async apply(ctx: AuthContext, body: unknown) {
    const dto = parse(billScanApplySchema, body);
    this.requireApplyBillScan(ctx, dto.outletId);
    await this.authz.requireOutletExists(ctx, dto.outletId);

    const location = await this.prisma.inventoryLocation.findFirst({
      where: { id: dto.locationId, organizationId: ctx.organizationId },
    });
    if (!location) badRequest('Stock location not found', 'LOCATION_NOT_FOUND');
    if (location.outletId !== dto.outletId) {
      badRequest('The stock location does not belong to the selected outlet', 'LOCATION_OUTLET_MISMATCH');
    }

    const activeLines = dto.lines.filter((l) => l.updateInventory || l.includeInRecipe);
    if (activeLines.length === 0) {
      badRequest('Select at least one line to update inventory or include in the recipe', 'NO_LINES_SELECTED');
    }

    const unitIds = Array.from(new Set(activeLines.map((l) => l.unitId)));
    const itemIds = Array.from(new Set(activeLines.map((l) => l.inventoryItemId).filter(Boolean) as string[]));
    const catIds = Array.from(new Set(activeLines.map((l) => l.newItemCategoryId).filter(Boolean) as string[]));

    const [units, existingItems, existingSkus, categories] = await Promise.all([
      this.prisma.unitOfMeasure.findMany({ where: { id: { in: unitIds }, organizationId: ctx.organizationId } }),
      this.prisma.inventoryItem.findMany({
        where: { id: { in: itemIds }, organizationId: ctx.organizationId },
        include: { baseUnit: true },
      }),
      this.prisma.inventoryItem.findMany({ where: { organizationId: ctx.organizationId }, select: { sku: true } }),
      this.prisma.inventoryCategory.findMany({
        where: { organizationId: ctx.organizationId },
        orderBy: { name: 'asc' },
      }),
    ]);

    const unitMap = new Map(units.map((u) => [u.id, u]));
    const itemMap = new Map<string, any>(existingItems.map((i) => [i.id, i]));
    const takenSkus = new Set(existingSkus.map((i) => i.sku.toUpperCase()));
    const validCatIds = new Set(categories.map((c) => c.id));
    for (const cid of catIds) {
      if (!validCatIds.has(cid)) badRequest('Selected inventory category was not found', 'INVENTORY_CATEGORY_NOT_FOUND');
    }

    const allOrgUoms = await this.prisma.unitOfMeasure.findMany({
      where: { organizationId: ctx.organizationId },
      orderBy: [{ kind: 'asc' }, { factorToBase: 'asc' }],
    });

    const deterministicUuid = (seed: string): string => {
      const h = createHash('sha1').update(seed).digest('hex');
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
    };
    const sourceId = dto.idempotencyKey
      ? /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(dto.idempotencyKey)
        ? dto.idempotencyKey
        : deterministicUuid(`bill-scan:${dto.idempotencyKey}`)
      : randomUUID();
    const referenceNo = dto.billNumber?.trim() || `BILL-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;
    const billNoteParts = [
      'AI bill scan',
      dto.vendorName ? `Vendor: ${dto.vendorName}` : null,
      dto.billNumber ? `Bill: ${dto.billNumber}` : null,
      dto.billDate ? `Date: ${dto.billDate}` : null,
      dto.imageUrl ? `Photo: ${dto.imageUrl}` : null,
    ].filter(Boolean);
    const billTraceNote = billNoteParts.join(' · ');

    const result = await this.prisma.$transaction(async (tx) => {
      const createdItems: { id: string; name: string; sku: string; baseUnitCode: string }[] = [];
      const updatedCosts: { id: string; name: string; oldCost: number; newCost: number }[] = [];
      const movements: {
        movementId: string;
        inventoryItemId: string;
        itemName: string;
        unitCode: string;
        quantityDelta: number;
        onHandAfter: number;
        movementType: string;
      }[] = [];
      const resolvedIngredients: {
        inventoryItemId: string;
        subRecipeId: null;
        quantityBase: number;
        enteredQuantity: number;
        unitId: string;
        wastagePercent: number;
        notes: string | null;
        sortOrder: number;
      }[] = [];

      for (let idx = 0; idx < activeLines.length; idx += 1) {
        const line = activeLines[idx];
        const unit = unitMap.get(line.unitId);
        if (!unit) badRequest(`Line ${idx + 1} (${line.rawName}): unit of measure not found`, 'UNIT_REQUIRED');

        let item: any = line.inventoryItemId ? itemMap.get(line.inventoryItemId) : null;

        if (!item) {
          if (!line.createNewItem) {
            badRequest(`Line ${idx + 1} (${line.rawName}): match to an existing inventory item or enable "Create new item".`, 'ITEM_MATCH_REQUIRED');
          }
          const newName = (line.newItemName || line.rawName).trim();
          const requestedSku = line.newItemSku?.trim().toUpperCase();
          const sku = requestedSku && !takenSkus.has(requestedSku) ? requestedSku : this.generateSku(newName, takenSkus);
          if (requestedSku && sku !== requestedSku) {
            takenSkus.add(sku);
          } else {
            takenSkus.add(sku);
          }

          // Choose canonical base unit (factorToBase = 1) of the same kind as the bill unit
          const baseUnit =
            allOrgUoms.find((u) => u.kind === unit.kind && Number(u.factorToBase) === 1) ?? unit;
          const unitCostInBase = computeUnitCostInBase(
            Number(line.unitPrice ?? 0),
            { kind: unit.kind, factorToBase: Number(unit.factorToBase) },
            { kind: baseUnit.kind, factorToBase: Number(baseUnit.factorToBase) },
          );

          item = await tx.inventoryItem.create({
            data: {
              organizationId: ctx.organizationId,
              sku,
              name: newName,
              categoryId: line.newItemCategoryId ?? null,
              baseUnitId: baseUnit.id,
              purchaseUnitId: unit.id !== baseUnit.id ? unit.id : null,
              reorderLevel: 0,
              costPerBaseUnit: unitCostInBase,
              isActive: true,
            },
            include: { baseUnit: true },
          });
          itemMap.set(item.id, item);
          createdItems.push({ id: item.id, name: item.name, sku: item.sku, baseUnitCode: baseUnit.code });
        }

        let quantityBase: number;
        try {
          quantityBase = convertToItemBase(
            Number(line.quantity),
            { kind: unit.kind, factorToBase: Number(unit.factorToBase) },
            { kind: item.baseUnit.kind, factorToBase: Number(item.baseUnit.factorToBase) },
          );
        } catch (err) {
          badRequest(`Line ${idx + 1} (${line.rawName}): ${(err as Error).message}`, 'UNIT_MISMATCH');
        }

        const unitCostBase =
          Number(line.unitPrice ?? 0) > 0
            ? computeUnitCostInBase(
                Number(line.unitPrice),
                { kind: unit.kind, factorToBase: Number(unit.factorToBase) },
                { kind: item.baseUnit.kind, factorToBase: Number(item.baseUnit.factorToBase) },
              )
            : Number(item.costPerBaseUnit);

        if (dto.mode === 'STOCK_IN' && dto.updateUnitCosts && Number(line.unitPrice ?? 0) > 0 && unitCostBase > 0) {
          const oldCost = Number(item.costPerBaseUnit);
          if (Math.abs(oldCost - unitCostBase) > 0.0001) {
            await tx.inventoryItem.update({ where: { id: item.id }, data: { costPerBaseUnit: unitCostBase } });
            item.costPerBaseUnit = unitCostBase;
            updatedCosts.push({ id: item.id, name: item.name, oldCost, newCost: unitCostBase });
          }
        }

        if (line.updateInventory) {
          const isStockIn = dto.mode === 'STOCK_IN';
          const signedQty = isStockIn ? quantityBase : -quantityBase;
          const movementType = isStockIn ? 'PURCHASE_RECEIPT' : 'CONSUMPTION';
          const lineSourceId = deterministicUuid(`${sourceId}:${idx}:${item.id}:${movementType}`);
          const posted = await this.ledger.post(tx, {
            organizationId: ctx.organizationId,
            outletId: dto.outletId,
            locationId: location.id,
            inventoryItemId: item.id,
            movementType,
            quantity: signedQty,
            unitCost: unitCostBase,
            totalCost: round2(signedQty * unitCostBase),
            sourceType: 'BILL_SCAN',
            sourceId,
            sourceLineId: lineSourceId,
            referenceNo,
            reason: `${isStockIn ? 'Stock in' : 'Consumption'} via AI bill scan (${line.rawName})`,
            notes: billTraceNote,
            createdByUserId: ctx.userId,
          });
          movements.push({
            movementId: posted.movementId,
            inventoryItemId: item.id,
            itemName: item.name,
            unitCode: item.baseUnit.code,
            quantityDelta: signedQty,
            onHandAfter: posted.onHandAfter,
            movementType,
          });
        }

        if (line.includeInRecipe) {
          resolvedIngredients.push({
            inventoryItemId: item.id,
            subRecipeId: null,
            quantityBase,
            enteredQuantity: round4(Number(line.quantity)),
            unitId: unit.id,
            wastagePercent: Number(line.wastagePercent ?? 0),
            notes: line.notes ?? null,
            sortOrder: resolvedIngredients.length,
          });
        }
      }

      // Recipe creation / versioning
      let recipeSummary: {
        id: string;
        name: string;
        menuItemId: string;
        menuItemName: string;
        version: number;
        totalCost: number;
        costPerServing: number;
        ingredientCount: number;
        action: 'CREATED' | 'VERSION_CREATED';
      } | null = null;

      if (dto.recipe && dto.recipe.mode !== 'NONE') {
        if (resolvedIngredients.length === 0) {
          badRequest('Include at least one ingredient in the recipe, or switch recipe mode to "Inventory only".', 'NO_RECIPE_INGREDIENTS');
        }

        if (dto.recipe.mode === 'CREATE') {
          let menuItemId = dto.recipe.menuItemId;
          let menuItemName = '';

          if (!menuItemId && dto.recipe.newMenuItem) {
            let categoryId = dto.recipe.newMenuItem.categoryId;
            if (!categoryId) {
              const firstCat = await tx.menuCategory.findFirst({
                where: { organizationId: ctx.organizationId, isActive: true },
                orderBy: { sortOrder: 'asc' },
                select: { id: true },
              });
              if (!firstCat) badRequest('Create a menu category first before adding a new dish.', 'MENU_CATEGORY_REQUIRED');
              categoryId = firstCat.id;
            }
            const createdMenuItem = await tx.menuItem.create({
              data: {
                organizationId: ctx.organizationId,
                categoryId,
                name: dto.recipe.newMenuItem.name,
                basePrice: dto.recipe.newMenuItem.basePrice ?? 0,
                taxRate: dto.recipe.newMenuItem.taxRate ?? 5,
                isVeg: dto.recipe.newMenuItem.isVeg ?? true,
                isActive: true,
              },
            });
            menuItemId = createdMenuItem.id;
            menuItemName = createdMenuItem.name;
          } else if (menuItemId) {
            const existingMenuItem = await tx.menuItem.findFirst({
              where: { id: menuItemId, organizationId: ctx.organizationId },
            });
            if (!existingMenuItem) badRequest('Selected menu item not found', 'MENU_ITEM_NOT_FOUND');
            menuItemName = existingMenuItem.name;
            const existingRecipe = await tx.recipe.findUnique({ where: { menuItemId } });
            if (existingRecipe) {
              conflict(
                `A recipe already exists for "${menuItemName}". Choose "Update existing recipe" to add a new version instead.`,
                'RECIPE_EXISTS',
              );
            }
          } else {
            badRequest('Select an existing menu item or create a new dish for this recipe.', 'MENU_ITEM_REQUIRED');
          }

          const recipeName = dto.recipe.name?.trim() || `${menuItemName} — Standard Recipe`;
          const recipe = await tx.recipe.create({
            data: {
              organizationId: ctx.organizationId,
              menuItemId,
              name: recipeName,
              description: dto.recipe.instructions ?? `Created from bill photo (${referenceNo})`,
            },
          });
          const version = await tx.recipeVersion.create({
            data: {
              organizationId: ctx.organizationId,
              recipeId: recipe.id,
              version: 1,
              status: 'ACTIVE',
              yieldQty: dto.recipe.yieldQty ?? 1,
              yieldUnit: dto.recipe.yieldUnit ?? 'portion',
              portionSize: dto.recipe.portionSize ?? null,
              instructions: dto.recipe.instructions ?? null,
              notes: billTraceNote,
              createdByUserId: ctx.userId,
              ingredients: { create: resolvedIngredients },
            },
          });
          const computed = await computeRecipeVersionById(tx, version.id);
          await tx.recipeVersion.update({
            where: { id: version.id },
            data: { totalCost: computed?.totalCost ?? 0, costPerServing: computed?.costPerServing ?? 0 },
          });
          await tx.recipe.update({ where: { id: recipe.id }, data: { currentVersionId: version.id } });
          recipeSummary = {
            id: recipe.id,
            name: recipe.name,
            menuItemId,
            menuItemName,
            version: 1,
            totalCost: computed?.totalCost ?? 0,
            costPerServing: computed?.costPerServing ?? 0,
            ingredientCount: resolvedIngredients.length,
            action: 'CREATED',
          };
        } else if (dto.recipe.mode === 'NEW_VERSION') {
          if (!dto.recipe.recipeId) badRequest('Choose an existing recipe to update.', 'RECIPE_REQUIRED');
          const existingRecipe = await tx.recipe.findFirst({
            where: { id: dto.recipe.recipeId, organizationId: ctx.organizationId },
            include: {
              menuItem: { select: { name: true } },
              versions: { orderBy: { version: 'desc' }, take: 1 },
            },
          });
          if (!existingRecipe) notFound('Recipe not found');
          const nextVersion = (existingRecipe.versions[0]?.version ?? 0) + 1;
          await tx.recipeVersion.updateMany({
            where: { recipeId: existingRecipe.id, status: 'ACTIVE' },
            data: { status: 'ARCHIVED', effectiveTo: new Date() },
          });
          const version = await tx.recipeVersion.create({
            data: {
              organizationId: ctx.organizationId,
              recipeId: existingRecipe.id,
              version: nextVersion,
              status: 'ACTIVE',
              yieldQty: dto.recipe.yieldQty ?? 1,
              yieldUnit: dto.recipe.yieldUnit ?? 'portion',
              portionSize: dto.recipe.portionSize ?? null,
              instructions: dto.recipe.instructions ?? null,
              notes: billTraceNote,
              createdByUserId: ctx.userId,
              ingredients: { create: resolvedIngredients },
            },
          });
          const computed = await computeRecipeVersionById(tx, version.id);
          await tx.recipeVersion.update({
            where: { id: version.id },
            data: { totalCost: computed?.totalCost ?? 0, costPerServing: computed?.costPerServing ?? 0 },
          });
          await tx.recipe.update({
            where: { id: existingRecipe.id },
            data: {
              name: dto.recipe.name?.trim() || existingRecipe.name,
              currentVersionId: version.id,
            },
          });
          recipeSummary = {
            id: existingRecipe.id,
            name: dto.recipe.name?.trim() || existingRecipe.name,
            menuItemId: existingRecipe.menuItemId,
            menuItemName: existingRecipe.menuItem.name,
            version: nextVersion,
            totalCost: computed?.totalCost ?? 0,
            costPerServing: computed?.costPerServing ?? 0,
            ingredientCount: resolvedIngredients.length,
            action: 'VERSION_CREATED',
          };
        }
      }

      await this.audit.log(
        {
          organizationId: ctx.organizationId,
          outletId: dto.outletId,
          userId: ctx.userId,
          action: 'inventory.bill_scan_applied',
          entityType: recipeSummary ? 'RECIPE' : 'STOCK_MOVEMENT',
          entityId: recipeSummary?.id ?? movements[0]?.movementId ?? sourceId,
          after: {
            mode: dto.mode,
            referenceNo,
            vendorName: dto.vendorName ?? null,
            imageUrl: dto.imageUrl ?? null,
            locationId: location.id,
            createdItemsCount: createdItems.length,
            movementsCount: movements.length,
            updatedCostsCount: updatedCosts.length,
            recipe: recipeSummary,
          },
        },
        tx,
      );

      return {
        referenceNo,
        mode: dto.mode,
        locationName: location.name,
        createdItems,
        updatedCosts,
        movements,
        recipe: recipeSummary,
      };
    });

    return result;
  }
}
