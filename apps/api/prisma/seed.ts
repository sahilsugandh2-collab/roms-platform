/* eslint-disable no-console */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { DEMO_ACCOUNTS, PERMISSIONS, ROLE_TEMPLATES } from '@roms/shared-types';
import { hashPassword } from '../src/common/password';
import { StockLedgerService } from '../src/modules/inventory/stock-ledger.service';
import { round4 } from '../src/common/dates';
import * as D from './seed-data';
import { seedDemoData } from './seed-demo';

const envFile = resolve(process.cwd(), '.env');
if (existsSync(envFile) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envFile);
}

const prisma = new PrismaClient({ log: ['warn', 'error'] });
const ledger = new StockLedgerService(prisma as any);

/** Deterministic UUID (name-based) so re-running the seed remains idempotent. */
function detUuid(name: string): string {
  const h = createHash('sha1').update(name).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const OPENING_FACTOR: Record<string, number> = { outlet1: 1, outlet2: 0.7, outlet3: 0.5 };

function log(msg: string) {
  console.log(`[seed] ${msg}`);
}

async function main() {
  const password = process.env.SEED_DEFAULT_PASSWORD || 'Password@123';
  log('Seeding permissions & role templates…');
  for (const p of PERMISSIONS) {
    await prisma.permission.upsert({ where: { code: p.code }, create: { code: p.code, module: p.module, action: p.action, description: p.description }, update: { module: p.module, action: p.action, description: p.description } });
  }
  const permRows = await prisma.permission.findMany();
  const permByCode = new Map(permRows.map((p) => [p.code, p.id]));

  // ── Organization ────────────────────────────────────────────────
  let org = await prisma.organization.findFirst({ where: { name: 'Spice Route Hospitality' } });
  if (!org) {
    org = await prisma.organization.create({
      data: {
        name: 'Spice Route Hospitality',
        legalName: 'Spice Route Hospitality Pvt. Ltd. (demo)',
        phone: '+91 40 2355 1100',
        email: 'hello@spiceroute.test',
        address: 'Corporate Office, Road No. 36, Jubilee Hills, Hyderabad',
        currency: 'INR',
        timezone: 'Asia/Kolkata',
        settings: { dateFormat: 'DD-MM-YYYY', enableQrOrdering: true },
      },
    });
  }
  const orgId = org.id;

  // ── Roles from templates ────────────────────────────────────────
  const roleByCode = new Map<string, string>();
  for (const t of ROLE_TEMPLATES) {
    let role = await prisma.role.findFirst({ where: { organizationId: orgId, code: t.code } });
    if (!role) {
      role = await prisma.role.create({ data: { organizationId: orgId, code: t.code, name: t.name, description: t.description, isSystem: true } });
    }
    const existing = await prisma.rolePermission.count({ where: { roleId: role.id } });
    if (existing === 0) {
      const rows = t.permissions.map((c) => ({ roleId: role!.id, permissionId: permByCode.get(c)! })).filter((r) => r.permissionId);
      if (rows.length) await prisma.rolePermission.createMany({ data: rows, skipDuplicates: true });
    } else if (t.permissions.includes('inventory:bill_scan')) {
      const billScanPermId = permByCode.get('inventory:bill_scan');
      if (billScanPermId) {
        await prisma.rolePermission.createMany({ data: [{ roleId: role.id, permissionId: billScanPermId }], skipDuplicates: true });
      }
    }
    roleByCode.set(t.code, role.id);
  }

  // ── Outlets ─────────────────────────────────────────────────────
  const outletByKey: Record<string, { id: string; name: string; code: string }> = {};
  for (const o of D.OUTLETS) {
    let row = await prisma.outlet.findFirst({ where: { organizationId: orgId, code: o.code } });
    if (!row) {
      row = await prisma.outlet.create({
        data: {
          organizationId: orgId, name: o.name, code: o.code, address: o.address, city: o.city, state: o.state, pincode: o.pincode, phone: o.phone, email: o.email,
          timezone: 'Asia/Kolkata', taxConfig: D.DEFAULT_TAX_CONFIG, settings: D.DEFAULT_OUTLET_SETTINGS, isActive: true,
        },
      });
    }
    outletByKey[o.key] = { id: row.id, name: row.name, code: row.code };
  }

  // ── Departments ─────────────────────────────────────────────────
  const deptByKey: Record<string, string> = {};
  for (const d of D.DEPARTMENTS) {
    let row = await prisma.department.findFirst({ where: { organizationId: orgId, name: d.name } });
    if (!row) row = await prisma.department.create({ data: { organizationId: orgId, name: d.name, description: d.description } });
    deptByKey[d.key] = row.id;
  }

  // ── Units of measure ────────────────────────────────────────────
  const uomByCode: Record<string, { id: string; kind: string; factorToBase: number }> = {};
  for (const u of D.UOMS) {
    let row = await prisma.unitOfMeasure.findFirst({ where: { organizationId: orgId, code: u.code } });
    if (!row) row = await prisma.unitOfMeasure.create({ data: { organizationId: orgId, code: u.code, name: u.name, kind: u.kind as any, factorToBase: u.factorToBase, isSystem: true } });
    uomByCode[u.code] = { id: row.id, kind: row.kind, factorToBase: Number(row.factorToBase) };
  }

  // ── Users & role assignments ────────────────────────────────────
  log('Seeding demo users…');
  const userByEmail: Record<string, { id: string; fullName: string; email: string }> = {};
  for (const acc of DEMO_ACCOUNTS) {
    let user = await prisma.user.findFirst({ where: { organizationId: orgId, email: acc.email } });
    if (!user) {
      user = await prisma.user.create({
        data: { organizationId: orgId, email: acc.email, passwordHash: await hashPassword(password), fullName: acc.fullName, isActive: true, mustChangePassword: false },
      });
    }
    userByEmail[acc.email] = { id: user.id, fullName: user.fullName, email: user.email };
    const outletId = acc.outlets === 'all' ? null : outletByKey[acc.outlets].id;
    const roleId = roleByCode.get(acc.role)!;
    const existing = await prisma.userRoleAssignment.findFirst({ where: { organizationId: orgId, userId: user.id, roleId, outletId } });
    if (!existing) await prisma.userRoleAssignment.create({ data: { organizationId: orgId, userId: user.id, roleId, outletId } });
  }

  // ── Kitchen stations (per outlet) ───────────────────────────────
  const stationByKey: Record<string, string> = {};
  for (const o of D.OUTLETS) {
    for (const s of D.STATIONS) {
      let row = await prisma.kitchenStation.findFirst({ where: { outletId: outletByKey[o.key].id, code: s.code } });
      if (!row) row = await prisma.kitchenStation.create({ data: { organizationId: orgId, outletId: outletByKey[o.key].id, name: s.name, code: s.code, description: s.description, sortOrder: s.sortOrder } });
      stationByKey[`${o.key}:${s.code}`] = row.id;
    }
  }

  // ── Employees for outlet-scoped demo accounts ───────────────────
  const employeeByEmail: Record<string, { id: string; userId: string | null; outletId: string | null; fullName: string }> = {};
  let empSeq = 0;
  for (const acc of DEMO_ACCOUNTS) {
    const spec = D.EMPLOYEE_FOR_ACCOUNT[acc.email];
    if (!spec) continue;
    empSeq += 1;
    const user = userByEmail[acc.email];
    const outletId = outletByKey[spec.outlet].id;
    let emp = await prisma.employee.findFirst({ where: { organizationId: orgId, userId: user.id } });
    if (!emp) {
      emp = await prisma.employee.create({
        data: {
          organizationId: orgId, userId: user.id, employeeCode: `EMP-${String(empSeq).padStart(3, '0')}`, fullName: acc.fullName, email: acc.email,
          phone: `+91 98490 2${String(empSeq).padStart(4, '0')}`, departmentId: deptByKey[spec.department], designation: spec.designation, outletId,
          stationId: spec.stationCode ? stationByKey[`${spec.outlet}:${spec.stationCode}`] : null, joiningDate: new Date('2024-01-15T00:00:00.000Z'),
          employmentStatus: 'ACTIVE', employmentType: 'FULL_TIME',
        },
      });
    }
    employeeByEmail[acc.email] = { id: emp.id, userId: emp.userId, outletId: emp.outletId, fullName: emp.fullName };
  }

  // ── Suppliers ───────────────────────────────────────────────────
  const supplierByKey: Record<string, { id: string; name: string }> = {};
  for (const s of D.SUPPLIERS) {
    let row = await prisma.supplier.findFirst({ where: { organizationId: orgId, name: s.name } });
    if (!row) {
      row = await prisma.supplier.create({ data: { organizationId: orgId, name: s.name, contactPerson: s.contactPerson, phone: s.phone, email: s.email, address: s.address, gstin: s.gstin, paymentTermsDays: s.paymentTermsDays, isActive: true } });
    }
    supplierByKey[s.key] = { id: row.id, name: row.name };
  }

  // ── Inventory categories, items, supplier links ─────────────────
  const invCatByName: Record<string, string> = {};
  for (const name of D.INVENTORY_CATEGORIES) {
    let row = await prisma.inventoryCategory.findFirst({ where: { organizationId: orgId, name } });
    if (!row) row = await prisma.inventoryCategory.create({ data: { organizationId: orgId, name } });
    invCatByName[name] = row.id;
  }
  const itemByKey: Record<string, { id: string; name: string; sku: string; baseUnitId: string; baseCode: string; cost: number }> = {};
  for (const it of D.INVENTORY_ITEMS) {
    let row = await prisma.inventoryItem.findFirst({ where: { organizationId: orgId, sku: it.sku } });
    if (!row) {
      row = await prisma.inventoryItem.create({
        data: {
          organizationId: orgId, sku: it.sku, name: it.name, categoryId: invCatByName[it.category], baseUnitId: uomByCode[it.base].id, purchaseUnitId: uomByCode[it.purchase].id,
          defaultSupplierId: supplierByKey[it.supplier].id, reorderLevel: it.reorderLevel, reorderQty: it.reorderQty, costPerBaseUnit: it.cost, storageType: it.storage, isActive: true,
        },
      });
    }
    itemByKey[it.key] = { id: row.id, name: row.name, sku: row.sku, baseUnitId: row.baseUnitId, baseCode: it.base, cost: Number(row.costPerBaseUnit) };
    const link = await prisma.supplierItem.findUnique({ where: { supplierId_inventoryItemId: { supplierId: supplierByKey[it.supplier].id, inventoryItemId: row.id } } });
    if (!link) {
      await prisma.supplierItem.create({ data: { supplierId: supplierByKey[it.supplier].id, inventoryItemId: row.id, lastPurchasePrice: round4(it.cost * uomByCode[it.base === 'G' ? 'KG' : it.base === 'ML' ? 'L' : 'DOZEN'].factorToBase), leadTimeDays: 2, isPreferred: true } });
    }
  }

  // ── Stock locations ─────────────────────────────────────────────
  const locationByKey: Record<string, string> = {};
  const locationSpecs: { type: 'MAIN_STORE' | 'KITCHEN' | 'BAR'; name: string; code: string; outlets: string[] }[] = [
    { type: 'MAIN_STORE', name: 'Main Store', code: 'MAIN', outlets: ['outlet1', 'outlet2', 'outlet3'] },
    { type: 'KITCHEN', name: 'Kitchen Store', code: 'KITCHEN', outlets: ['outlet1', 'outlet2', 'outlet3'] },
    { type: 'BAR', name: 'Beverage Counter', code: 'BAR', outlets: ['outlet1'] },
  ];
  for (const spec of locationSpecs) {
    for (const okey of spec.outlets) {
      const outletId = outletByKey[okey].id;
      let row = await prisma.inventoryLocation.findFirst({ where: { outletId, code: spec.code } });
      if (!row) row = await prisma.inventoryLocation.create({ data: { organizationId: orgId, outletId, name: spec.name, code: spec.code, type: spec.type, isActive: true } });
      locationByKey[`${okey}:${spec.code}`] = row.id;
    }
  }

  // ── Modifier groups ─────────────────────────────────────────────
  const modGroupByKey: Record<string, string> = {};
  for (const g of D.MODIFIER_GROUPS) {
    let row = await prisma.modifierGroup.findFirst({ where: { organizationId: orgId, name: g.name } });
    if (!row) {
      row = await prisma.modifierGroup.create({
        data: { organizationId: orgId, name: g.name, minSelect: g.minSelect, maxSelect: g.maxSelect, isRequired: g.isRequired, sortOrder: g.sortOrder, options: { create: g.options.map((o, i) => ({ name: o.name, priceDelta: o.priceDelta, sortOrder: i })) } },
      });
    }
    modGroupByKey[g.key] = row.id;
  }

  // ── Menu categories, items, modifier links, station routes ──────
  log('Seeding menu, modifiers and station routes…');
  const categoryIdByKey: Record<string, string> = {};
  const categoryNameByKey: Record<string, string> = {};
  for (const c of D.MENU_CATEGORIES) {
    let row = await prisma.menuCategory.findFirst({ where: { organizationId: orgId, name: c.name } });
    if (!row) row = await prisma.menuCategory.create({ data: { organizationId: orgId, name: c.name, description: c.description, sortOrder: c.sortOrder, isActive: true } });
    categoryIdByKey[c.key] = row.id;
    categoryNameByKey[c.key] = row.name;
  }
  const menuByKey: Record<string, { id: string; name: string; price: number; taxRate: number; isVeg: boolean; categoryId: string; categoryName: string; unitCost: number }> = {};
  let miSeq = 0;
  for (const mi of D.MENU_ITEMS) {
    miSeq += 1;
    let row = await prisma.menuItem.findFirst({ where: { organizationId: orgId, name: mi.name } });
    if (!row) {
      row = await prisma.menuItem.create({
        data: { organizationId: orgId, categoryId: categoryIdByKey[mi.category], name: mi.name, description: mi.description, sku: `MI-${String(miSeq).padStart(3, '0')}`, basePrice: mi.price, taxRate: mi.taxRate, isVeg: mi.veg, isActive: true, prepMinutes: mi.prepMinutes },
      });
    }
    for (const gkey of mi.modifiers ?? []) {
      const exists = await prisma.menuItemModifierGroup.findUnique({ where: { menuItemId_modifierGroupId: { menuItemId: row.id, modifierGroupId: modGroupByKey[gkey] } } });
      if (!exists) await prisma.menuItemModifierGroup.create({ data: { menuItemId: row.id, modifierGroupId: modGroupByKey[gkey] } });
    }
    for (const o of D.OUTLETS) {
      const outletId = outletByKey[o.key].id;
      const existingSetting = await prisma.menuItemOutletSetting.findUnique({ where: { menuItemId_outletId: { menuItemId: row.id, outletId } } });
      if (!existingSetting) await prisma.menuItemOutletSetting.create({ data: { menuItemId: row.id, outletId, price: mi.price, isAvailable: true, isQrEnabled: true } });
      for (const code of D.STATION_ROUTES[mi.key] ?? []) {
        const stationId = stationByKey[`${o.key}:${code}`];
        const route = await prisma.menuItemStationRoute.findUnique({ where: { menuItemId_stationId_outletId: { menuItemId: row.id, stationId, outletId } } });
        if (!route) await prisma.menuItemStationRoute.create({ data: { organizationId: orgId, outletId, menuItemId: row.id, stationId } });
      }
    }
    const unitCost = (D.RECIPES[mi.key] ?? []).reduce((a, [ik, q]) => a + q * itemByKey[ik].cost, 0);
    menuByKey[mi.key] = { id: row.id, name: row.name, price: Number(row.basePrice), taxRate: Number(row.taxRate), isVeg: row.isVeg, categoryId: row.categoryId, categoryName: categoryNameByKey[mi.category], unitCost: Math.round(unitCost * 10000) / 10000 };
  }

  // ── Recipes with version 1 ──────────────────────────────────────
  log('Seeding recipes…');
  const kitchenManagerId = userByEmail['kitchen.manager@spiceroute.test']?.id ?? null;
  for (const [miKey, ingredients] of Object.entries(D.RECIPES)) {
    const mi = menuByKey[miKey];
    if (!mi) continue;
    const existing = await prisma.recipe.findUnique({ where: { menuItemId: mi.id } });
    if (existing) continue;
    const totalCost = Math.round(ingredients.reduce((a, [ik, q]) => a + q * itemByKey[ik].cost, 0) * 10000) / 10000;
    await prisma.$transaction(async (tx) => {
      const recipe = await tx.recipe.create({ data: { organizationId: orgId, menuItemId: mi.id, name: `${mi.name} — Standard Recipe`, description: 'Demo standard portion recipe', isActive: true } });
      const version = await tx.recipeVersion.create({ data: { organizationId: orgId, recipeId: recipe.id, version: 1, status: 'ACTIVE', yieldQty: 1, yieldUnit: 'portion', totalCost, costPerServing: totalCost, createdByUserId: kitchenManagerId } });
      await tx.recipeIngredient.createMany({
        data: ingredients.map(([ik, q], idx) => ({ recipeVersionId: version.id, inventoryItemId: itemByKey[ik].id, quantityBase: q, enteredQuantity: q, unitId: itemByKey[ik].baseUnitId, wastagePercent: 0, sortOrder: idx })),
      });
      await tx.recipe.update({ where: { id: recipe.id }, data: { currentVersionId: version.id } });
    });
  }

  // ── Tables & QR tokens ──────────────────────────────────────────
  log('Seeding tables and QR tokens…');
  const tablesByOutlet: Record<string, { id: string; name: string }[]> = {};
  for (const o of D.OUTLETS) {
    tablesByOutlet[o.key] = [];
    const layout = D.TABLE_LAYOUT[o.key] ?? [];
    for (let i = 0; i < layout.length; i++) {
      const t = layout[i];
      let row = await prisma.restaurantTable.findFirst({ where: { outletId: outletByKey[o.key].id, name: t.name } });
      if (!row) row = await prisma.restaurantTable.create({ data: { organizationId: orgId, outletId: outletByKey[o.key].id, name: t.name, section: t.section, seats: t.seats, sortOrder: i + 1, status: 'AVAILABLE' } });
      tablesByOutlet[o.key].push({ id: row.id, name: row.name });
      if (o.key !== 'outlet3' && (o.key === 'outlet1' || i < 4)) {
        const active = await prisma.qrTableToken.findFirst({ where: { tableId: row.id, isActive: true } });
        if (!active) {
          const token = randomBytes(24).toString('base64url');
          await prisma.qrTableToken.create({ data: { organizationId: orgId, outletId: row.outletId, tableId: row.id, token, isActive: true } });
        }
      }
    }
  }

  // ── Opening stock through the append-only ledger ────────────────
  const openingCount = await prisma.stockMovement.count({ where: { organizationId: orgId, sourceType: 'OPENING' } });
  if (openingCount === 0) {
    log('Posting opening stock through the stock ledger…');
    for (const o of D.OUTLETS) {
      const outletId = outletByKey[o.key].id;
      const locationId = locationByKey[`${o.key}:MAIN`];
      for (const it of D.INVENTORY_ITEMS) {
        const item = itemByKey[it.key];
        const qty = round4(Math.max(it.base === 'PCS' ? 24 : 50, Math.round(it.opening * (OPENING_FACTOR[o.key] ?? 0.5))));
        await ledger.post(prisma as any, {
          organizationId: orgId, outletId, locationId, inventoryItemId: item.id, movementType: 'OPENING', quantity: qty,
          unitCost: item.cost, totalCost: Math.round(qty * item.cost * 100) / 100,
          sourceType: 'OPENING', sourceId: detUuid(`seed-opening:${o.key}`), sourceLineId: detUuid(`seed-opening:${o.key}:${it.sku}`),
          referenceNo: 'OPENING STOCK', reason: 'Opening stock (seed data)', createdByUserId: userByEmail['inventory@spiceroute.test']?.id ?? null,
        });
      }
    }
  }

  // ── Demo operational data (orders, finance, HR, quality, etc.) ──
  log('Seeding demo operational data…');
  await seedDemoData({
    prisma, orgId, ledger,
    outlets: outletByKey, users: userByEmail, employees: employeeByEmail, suppliers: supplierByKey, items: itemByKey, uoms: uomByCode,
    menuItems: menuByKey, locations: locationByKey, stations: stationByKey, departments: deptByKey, tables: tablesByOutlet, roles: Object.fromEntries(roleByCode),
  });

  log('Seed complete.');
  console.log(`\nDemo login: owner@spiceroute.test / ${password} (all demo accounts share this password)`);
  console.log('QR public page examples: open the Tables page in the web app or GET /api/v1/tables → activeQrToken.qrUrl');
}

main()
  .catch((err) => {
    console.error('[seed] FAILED', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
