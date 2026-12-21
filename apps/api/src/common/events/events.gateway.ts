import { Logger } from '@nestjs/common';
import { OnGatewayConnection, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { PrismaService } from '../prisma/prisma.service';
import { parseCookies, resolveSessionToken, sessionCookieName } from '../auth/auth.guard';
import { allowedWebOrigins } from '../origins';

function allowedOrigins(): string[] | boolean {
  const raw = allowedWebOrigins();
  return raw.length ? raw : true;
}

/**
 * Realtime event bus (Socket.IO). After a business transaction commits, services
 * call emitToOutlet / emitToUser. Clients only join rooms they are authorized for.
 */
@WebSocketGateway({
  cors: { origin: allowedOrigins(), credentials: true },
  transports: ['websocket', 'polling'],
})
export class EventsGateway implements OnGatewayConnection {
  @WebSocketServer()
  server!: Server;
  private readonly logger = new Logger('EventsGateway');

  constructor(private readonly prisma: PrismaService) {}

  async handleConnection(client: Socket): Promise<void> {
    try {
      const cookies = parseCookies(client.handshake.headers?.cookie);
      let token = cookies[sessionCookieName()] || null;
      const authToken = client.handshake.auth?.token as string | undefined;
      if (!token && authToken) token = authToken;
      if (!token) {
        client.disconnect(true);
        return;
      }
      const ctx = await resolveSessionToken(this.prisma, token);
      if (!ctx) {
        client.disconnect(true);
        return;
      }
      client.data.auth = ctx;
      await client.join(`user:${ctx.userId}`);
      const orgWide = ctx.assignments.some((a) => a.outletId === null);
      let outletIds: string[];
      if (orgWide) {
        const outlets = await this.prisma.outlet.findMany({ where: { organizationId: ctx.organizationId }, select: { id: true } });
        outletIds = outlets.map((o) => o.id);
      } else {
        outletIds = Array.from(new Set(ctx.assignments.map((a) => a.outletId).filter((x): x is string => !!x)));
      }
      client.data.outletIds = outletIds;
      for (const id of outletIds) await client.join(`outlet:${id}`);
      client.emit('connected', { userId: ctx.userId, outletIds });
    } catch (err) {
      this.logger.warn(`Socket connection rejected: ${(err as Error).message}`);
      client.disconnect(true);
    }
  }

  emitToOutlet(outletId: string, event: string, payload: unknown): void {
    this.server?.to(`outlet:${outletId}`).emit(event, payload);
  }

  emitToUser(userId: string, event: string, payload: unknown): void {
    this.server?.to(`user:${userId}`).emit(event, payload);
  }

  emitToUsers(userIds: string[], event: string, payload: unknown): void {
    for (const id of new Set(userIds)) this.emitToUser(id, event, payload);
  }

  emitToOrganization(_organizationId: string, outletIds: string[], event: string, payload: unknown): void {
    for (const id of new Set(outletIds)) this.emitToOutlet(id, event, payload);
  }
}
