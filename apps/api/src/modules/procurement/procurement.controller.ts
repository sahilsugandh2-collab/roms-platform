import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { AuthContext, CurrentAuth } from '../../common/auth/auth-context';
import { ProcurementService } from './procurement.service';

@Controller('procurement')
export class ProcurementController {
  constructor(private readonly proc: ProcurementService) {}

  // suppliers
  @Get('suppliers')
  listSuppliers(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.proc.listSuppliers(ctx, query);
  }

  @Post('suppliers')
  createSupplier(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.proc.createSupplier(ctx, body);
  }

  @Patch('suppliers/:id')
  updateSupplier(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.proc.updateSupplier(ctx, id, body);
  }

  @Post('supplier-items')
  upsertSupplierItem(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.proc.upsertSupplierItem(ctx, body);
  }

  // purchase requests
  @Get('purchase-requests')
  listRequests(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.proc.listRequests(ctx, query);
  }

  @Post('purchase-requests')
  createRequest(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.proc.createRequest(ctx, body);
  }

  @Post('purchase-requests/:id/decision')
  decideRequest(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.proc.decideRequest(ctx, id, body);
  }

  // purchase orders
  @Get('purchase-orders')
  listOrders(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.proc.listOrders(ctx, query);
  }

  @Post('purchase-orders')
  createOrder(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.proc.createOrder(ctx, body);
  }

  @Get('purchase-orders/:id')
  getOrder(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.proc.getOrder(ctx, id);
  }

  @Post('purchase-orders/:id/cancel')
  cancelOrder(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.proc.cancelOrder(ctx, id);
  }

  // goods receipts
  @Get('goods-receipts')
  listReceipts(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.proc.listReceipts(ctx, query);
  }

  @Post('goods-receipts')
  createReceipt(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.proc.createReceipt(ctx, body);
  }

  @Get('goods-receipts/:id')
  getReceipt(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.proc.getReceipt(ctx, id);
  }

  // supplier invoices & payments
  @Get('invoices')
  listInvoices(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.proc.listInvoices(ctx, query);
  }

  @Post('invoices')
  createInvoice(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.proc.createInvoice(ctx, body);
  }

  @Post('invoices/:id/payments')
  payInvoice(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.proc.payInvoice(ctx, id, body);
  }
}
