import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { AllExceptionsFilter } from '../../src/common/filters/all-exceptions.filter';
import { TransformInterceptor } from '../../src/common/interceptors/transform.interceptor';

export const API = '/api/v1';
export const PASSWORD = process.env.SEED_DEFAULT_PASSWORD || 'Password@123';

export interface TestCtx {
  app: INestApplication;
  http: any;
  prisma: PrismaService;
  tokens: Record<string, string>;
  me: Record<string, any>;
  ids: {
    orgId: string;
    outlet1: string;
    outlet2: string;
    outlet3: string;
    loc1Main: string;
    loc2Main: string;
    kg: string;
    stationMain: string;
    [key: string]: any;
  };
}

export const ACCOUNTS = {
  owner: 'owner@spiceroute.test',
  gm: 'gm@spiceroute.test',
  om1: 'outlet.manager@spiceroute.test',
  om2: 'outlet2.manager@spiceroute.test',
  cashier: 'cashier@spiceroute.test',
  waiter: 'waiter@spiceroute.test',
  floor: 'floor@spiceroute.test',
  chefMain: 'chef.main@spiceroute.test',
  chefTandoor: 'chef.tandoor@spiceroute.test',
  kitchenMgr: 'kitchen.manager@spiceroute.test',
  inv: 'inventory@spiceroute.test',
  purchase: 'purchase@spiceroute.test',
  accounts: 'accounts@spiceroute.test',
  sales: 'sales@spiceroute.test',
  quality: 'quality@spiceroute.test',
  hr: 'hr@spiceroute.test',
} as const;

export async function createTestApp(): Promise<TestCtx> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication({ logger: false });
  app.use(cookieParser());
  app.setGlobalPrefix('api/v1');
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new TransformInterceptor());
  await app.init();
  const http = app.getHttpServer();
  const prisma = app.get(PrismaService);
  const ctx: TestCtx = { app, http, prisma, tokens: {}, me: {}, ids: {} as TestCtx['ids'] };

  for (const [key, email] of Object.entries(ACCOUNTS)) {
    const res = await request(http).post(`${API}/auth/login`).send({ email, password: PASSWORD });
    if (res.status >= 300) throw new Error(`Login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
    ctx.tokens[key] = res.body.data.token;
    ctx.me[key] = res.body.data;
  }

  const orgId: string = ctx.me.owner.organization.id;
  ctx.ids.orgId = orgId;
  const outlets = ctx.me.owner.outlets as any[];
  ctx.ids.outlet1 = outlets.find((o) => o.code === 'HYD-JUB')!.id;
  ctx.ids.outlet2 = outlets.find((o) => o.code === 'HYD-BAN')!.id;
  ctx.ids.outlet3 = outlets.find((o) => o.code === 'HYD-GAC')!.id;
  const locs = await prisma.inventoryLocation.findMany({ where: { organizationId: orgId } });
  ctx.ids.loc1Main = locs.find((l) => l.outletId === ctx.ids.outlet1 && l.code === 'MAIN')!.id;
  ctx.ids.loc2Main = locs.find((l) => l.outletId === ctx.ids.outlet2 && l.code === 'MAIN')!.id;
  const units = await prisma.unitOfMeasure.findMany({ where: { organizationId: orgId } });
  ctx.ids.kg = units.find((u) => u.code === 'KG')!.id;
  ctx.ids.g = units.find((u) => u.code === 'G')!.id;
  const mainStation = await prisma.kitchenStation.findFirst({ where: { organizationId: orgId, outletId: ctx.ids.outlet1, code: 'MAIN' } });
  ctx.ids.stationMain = mainStation!.id;
  return ctx;
}

/** GET with bearer token. */
export function get(ctx: TestCtx, who: keyof typeof ACCOUNTS, path: string, outletId?: string) {
  const r = request(ctx.http).get(`${API}${path}`).set('Authorization', `Bearer ${ctx.tokens[who]}`);
  if (outletId) r.set('x-outlet-id', outletId);
  return r;
}

/** POST with bearer token. */
export function post(ctx: TestCtx, who: keyof typeof ACCOUNTS, path: string, body: unknown = {}, outletId?: string) {
  const r = request(ctx.http).post(`${API}${path}`).set('Authorization', `Bearer ${ctx.tokens[who]}`).send(body as object);
  if (outletId) r.set('x-outlet-id', outletId);
  return r;
}

/** PATCH with bearer token. */
export function patch(ctx: TestCtx, who: keyof typeof ACCOUNTS, path: string, body: unknown = {}, outletId?: string) {
  const r = request(ctx.http).patch(`${API}${path}`).set('Authorization', `Bearer ${ctx.tokens[who]}`).send(body as object);
  if (outletId) r.set('x-outlet-id', outletId);
  return r;
}

export async function balance(ctx: TestCtx, locationId: string, inventoryItemId: string): Promise<{ onHand: number; reserved: number }> {
  const row = await ctx.prisma.stockBalance.findUnique({ where: { locationId_inventoryItemId: { locationId, inventoryItemId } } });
  return { onHand: row ? Number(row.onHand) : 0, reserved: row ? Number(row.reserved) : 0 };
}

export async function itemByName(ctx: TestCtx, name: string) {
  const row = await ctx.prisma.inventoryItem.findFirst({ where: { organizationId: ctx.ids.orgId, name } });
  if (!row) throw new Error(`Inventory item not found: ${name}`);
  return row;
}

export async function menuByName(ctx: TestCtx, name: string) {
  const row = await ctx.prisma.menuItem.findFirst({ where: { organizationId: ctx.ids.orgId, name } });
  if (!row) throw new Error(`Menu item not found: ${name}`);
  return row;
}

/**
 * Build an order line for a menu item, automatically choosing the first option of every
 * required modifier group (e.g. "Spice Level: Mild") so the order passes validation.
 */
export async function lineFor(ctx: TestCtx, name: string, quantity: number) {
  const item = await ctx.prisma.menuItem.findFirst({
    where: { organizationId: ctx.ids.orgId, name },
    include: {
      modifierGroups: {
        orderBy: { sortOrder: 'asc' },
        include: { modifierGroup: { include: { options: { where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } } } },
      },
    },
  });
  if (!item) throw new Error(`Menu item not found: ${name}`);
  const modifierOptionIds: string[] = [];
  for (const link of item.modifierGroups) {
    const g = link.modifierGroup;
    if (g.isRequired && g.options.length > 0) {
      const needed = Math.max(1, g.minSelect ?? 1);
      for (const opt of g.options.slice(0, needed)) modifierOptionIds.push(opt.id);
    }
  }
  return { menuItemId: item.id, quantity, modifierOptionIds };
}

export function errCode(res: request.Response): string | undefined {
  return res.body?.error?.code;
}
