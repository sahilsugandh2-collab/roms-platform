import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { StockMovementType } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { badRequest, conflict, notFound } from '../../common/errors';
import { round4 } from '../../common/dates';

export interface MovementInput {
  organizationId: string;
  outletId: string;
  locationId: string;
  inventoryItemId: string;
  batchId?: string | null;
  movementType: StockMovementType;
  /** Signed change to on-hand stock (positive = stock in, negative = stock out). */
  quantity: number;
  /** Signed change to reserved stock (RESERVATION +, RESERVATION_RELEASE / CONSUMPTION -). */
  reservedDelta?: number;
  unitCost?: number | null;
  totalCost?: number | null;
  sourceType: string;
  sourceId: string;
  sourceLineId: string;
  referenceNo?: string | null;
  reason?: string | null;
  notes?: string | null;
  reversalOfId?: string | null;
  createdByUserId?: string | null;
  approvedByUserId?: string | null;
}

export interface PostedMovement {
  movementId: string;
  onHandAfter: number;
  reservedAfter: number;
  duplicate: boolean;
}

/**
 * Append-only stock ledger. Every stock change goes through `post`, which
 * atomically locks the balance row, validates invariants (no negative stock,
 * reserved never exceeds on-hand) and appends a movement row. Corrections are
 * posted as REVERSAL movements; the database trigger forbids UPDATE/DELETE.
 */
@Injectable()
export class StockLedgerService {
  constructor(private readonly prisma: PrismaService) {}

  /** First active stock location of the outlet (MAIN_STORE preferred by enum order). */
  async defaultLocationId(tx: any, outletId: string): Promise<string> {
    const loc = await tx.inventoryLocation.findFirst({
      where: { outletId, isActive: true },
      orderBy: [{ type: 'asc' }, { createdAt: 'asc' }],
      select: { id: true },
    });
    if (!loc) badRequest('No active inventory location is configured for this outlet', 'NO_STOCK_LOCATION');
    return loc.id as string;
  }

  private async lockBalance(tx: any, input: MovementInput): Promise<{ id: string; onHand: number; reserved: number }> {
    await tx.$executeRaw`
      INSERT INTO stock_balances (id, "organizationId", "outletId", "locationId", "inventoryItemId", "onHand", "reserved", "createdAt", "updatedAt")
      VALUES (${randomUUID()}::uuid, ${input.organizationId}::uuid, ${input.outletId}::uuid, ${input.locationId}::uuid, ${input.inventoryItemId}::uuid, 0, 0, NOW(), NOW())
      ON CONFLICT ("locationId", "inventoryItemId") DO NOTHING`;
    const rows = await tx.$queryRaw<{ id: string; onHand: unknown; reserved: unknown }[]>`
      SELECT id, "onHand", "reserved" FROM stock_balances
      WHERE "locationId" = ${input.locationId}::uuid AND "inventoryItemId" = ${input.inventoryItemId}::uuid
      FOR UPDATE`;
    const row = rows[0];
    if (!row) throw new Error('Failed to lock stock balance row');
    return { id: row.id, onHand: Number(row.onHand), reserved: Number(row.reserved) };
  }

  /** Post one movement. Must be called inside a DB transaction. Idempotent on (source, line, type). */
  async post(tx: any, input: MovementInput): Promise<PostedMovement> {
    const existing = await tx.stockMovement.findUnique({
      where: {
        sourceType_sourceId_sourceLineId_movementType: {
          sourceType: input.sourceType,
          sourceId: input.sourceId,
          sourceLineId: input.sourceLineId,
          movementType: input.movementType,
        },
      },
    });
    if (existing) {
      return {
        movementId: existing.id,
        onHandAfter: Number(existing.onHandAfter),
        reservedAfter: Number(existing.reservedAfter),
        duplicate: true,
      };
    }

    const balance = await this.lockBalance(tx, input);
    const quantity = round4(input.quantity);
    const reservedDelta = round4(input.reservedDelta ?? 0);
    const onHandAfter = round4(balance.onHand + quantity);
    const reservedAfter = round4(balance.reserved + reservedDelta);

    if (onHandAfter < -0.00005) {
      const item = await tx.inventoryItem.findUnique({
        where: { id: input.inventoryItemId },
        select: { name: true, baseUnit: { select: { code: true } } },
      });
      conflict(
        `Insufficient stock for ${item?.name ?? 'item'}: ${balance.onHand.toFixed(3)} ${item?.baseUnit?.code ?? ''} on hand, ${Math.abs(quantity).toFixed(3)} required`,
        'INSUFFICIENT_STOCK',
        { inventoryItemId: input.inventoryItemId, onHand: balance.onHand, requested: Math.abs(quantity) },
      );
    }
    if (reservedAfter < -0.00005 || reservedAfter > onHandAfter + 0.00005) {
      const available = round4(balance.onHand - balance.reserved);
      const item = await tx.inventoryItem.findUnique({
        where: { id: input.inventoryItemId },
        select: { name: true, baseUnit: { select: { code: true } } },
      });
      conflict(
        `Not enough available stock for ${item?.name ?? 'item'}: ${available.toFixed(3)} ${item?.baseUnit?.code ?? ''} available, ${reservedDelta.toFixed(3)} more required`,
        'INSUFFICIENT_STOCK',
        { inventoryItemId: input.inventoryItemId, available, requested: reservedDelta },
      );
    }

    await tx.stockBalance.update({
      where: { id: balance.id },
      data: { onHand: onHandAfter, reserved: reservedAfter },
    });

    const movement = await tx.stockMovement.create({
      data: {
        organizationId: input.organizationId,
        outletId: input.outletId,
        locationId: input.locationId,
        inventoryItemId: input.inventoryItemId,
        batchId: input.batchId ?? null,
        movementType: input.movementType,
        quantity,
        reservedDelta,
        onHandAfter,
        reservedAfter,
        unitCost: input.unitCost ?? null,
        totalCost: input.totalCost ?? null,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        sourceLineId: input.sourceLineId,
        referenceNo: input.referenceNo ?? null,
        reason: input.reason ?? null,
        notes: input.notes ?? null,
        reversalOfId: input.reversalOfId ?? null,
        createdByUserId: input.createdByUserId ?? null,
        approvedByUserId: input.approvedByUserId ?? null,
      },
    });
    return { movementId: movement.id, onHandAfter, reservedAfter, duplicate: false };
  }

  /** Post a compensating REVERSAL entry for an existing movement (manual corrections only). */
  async reverse(tx: any, movementId: string, actorUserId: string | null, reason: string): Promise<PostedMovement> {
    const original = await tx.stockMovement.findUnique({ where: { id: movementId } });
    if (!original) notFound('Stock movement not found');
    const already = await tx.stockMovement.findFirst({ where: { reversalOfId: original.id }, select: { id: true } });
    if (already) conflict('This movement has already been reversed', 'ALREADY_REVERSED');
    const ref = randomUUID();
    return this.post(tx, {
      organizationId: original.organizationId,
      outletId: original.outletId,
      locationId: original.locationId,
      inventoryItemId: original.inventoryItemId,
      batchId: original.batchId,
      movementType: 'REVERSAL',
      quantity: -Number(original.quantity),
      reservedDelta: -Number(original.reservedDelta),
      unitCost: original.unitCost !== null ? Number(original.unitCost) : null,
      totalCost: original.totalCost !== null ? -Number(original.totalCost) : null,
      sourceType: 'REVERSAL',
      sourceId: ref,
      sourceLineId: ref,
      referenceNo: original.referenceNo,
      reason,
      reversalOfId: original.id,
      createdByUserId: actorUserId,
    });
  }
}
