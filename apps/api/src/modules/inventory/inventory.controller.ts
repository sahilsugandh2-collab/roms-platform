import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { AuthContext, CurrentAuth } from '../../common/auth/auth-context';
import { InventoryService } from './inventory.service';

@Controller('inventory')
export class InventoryController {
  constructor(private readonly inv: InventoryService) {}

  // units & categories
  @Get('uoms')
  listUoms(@CurrentAuth() ctx: AuthContext) {
    return this.inv.listUoms(ctx);
  }

  @Post('uoms')
  createUom(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.inv.createUom(ctx, body);
  }

  @Get('categories')
  listCategories(@CurrentAuth() ctx: AuthContext) {
    return this.inv.listCategories(ctx);
  }

  @Post('categories')
  createCategory(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.inv.createCategory(ctx, body);
  }

  // items
  @Get('items')
  listItems(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.inv.listItems(ctx, query);
  }

  @Post('items')
  createItem(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.inv.createItem(ctx, body);
  }

  @Get('items/:id')
  getItem(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.inv.getItem(ctx, id);
  }

  @Patch('items/:id')
  updateItem(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.inv.updateItem(ctx, id, body);
  }

  // locations
  @Get('locations')
  listLocations(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.inv.listLocations(ctx, query);
  }

  @Post('locations')
  createLocation(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.inv.createLocation(ctx, body);
  }

  // balances & ledger
  @Get('stock-levels')
  stockLevels(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.inv.stockLevels(ctx, query);
  }

  @Get('movements')
  movements(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.inv.movements(ctx, query);
  }

  @Post('opening-stock')
  openingStock(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.inv.openingStock(ctx, body);
  }

  @Post('manual-movements')
  manualMovement(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.inv.manualMovement(ctx, body);
  }

  // adjustments
  @Get('adjustments')
  listAdjustments(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.inv.listAdjustments(ctx, query);
  }

  @Post('adjustments')
  createAdjustment(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.inv.createAdjustment(ctx, body);
  }

  @Post('adjustments/:id/decision')
  decideAdjustment(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.inv.decideAdjustment(ctx, id, body);
  }

  // stock counts
  @Get('counts')
  listCounts(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.inv.listCounts(ctx, query);
  }

  @Post('counts')
  createCount(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.inv.createCount(ctx, body);
  }

  @Get('counts/:id')
  getCount(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.inv.getCount(ctx, id);
  }

  @Post('counts/:id/submit')
  submitCount(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.inv.submitCount(ctx, id, body);
  }

  @Post('counts/:id/approve')
  approveCount(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.inv.approveCount(ctx, id);
  }

  // transfers
  @Get('transfers')
  listTransfers(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.inv.listTransfers(ctx, query);
  }

  @Post('transfers')
  createTransfer(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.inv.createTransfer(ctx, body);
  }

  @Post('transfers/:id/ship')
  shipTransfer(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.inv.shipTransfer(ctx, id);
  }

  @Post('transfers/:id/receive')
  receiveTransfer(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.inv.receiveTransfer(ctx, id);
  }

  @Post('transfers/:id/cancel')
  cancelTransfer(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.inv.cancelTransfer(ctx, id);
  }
}
