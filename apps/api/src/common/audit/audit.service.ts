import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { serialize } from '../serialize';

export interface AuditInput {
  organizationId: string;
  outletId?: string | null;
  userId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** Append an audit log entry. Pass the transaction client to make it atomic with the business change. */
  async log(input: AuditInput, tx?: any): Promise<void> {
    const client = tx ?? this.prisma;
    const before = input.before !== undefined ? serialize(input.before) : undefined;
    const after = input.after !== undefined ? serialize(input.after) : undefined;
    const metadata = input.metadata !== undefined ? serialize(input.metadata) : undefined;
    await client.auditLog.create({
      data: {
        organizationId: input.organizationId,
        outletId: input.outletId ?? null,
        userId: input.userId ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        ...(before !== undefined && before !== null ? { before: JSON.parse(JSON.stringify(before)) } : {}),
        ...(after !== undefined && after !== null ? { after: JSON.parse(JSON.stringify(after)) } : {}),
        ...(metadata !== undefined && metadata !== null ? { metadata: JSON.parse(JSON.stringify(metadata)) } : {}),
        reason: input.reason ?? null,
        ipAddress: input.ipAddress ?? null,
      },
    });
  }
}
