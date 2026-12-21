import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { AuthContext, CurrentAuth } from '../../common/auth/auth-context';
import { MenuService } from './menu.service';

@Controller('menu')
export class MenuController {
  constructor(private readonly menu: MenuService) {}

  // categories
  @Get('categories')
  listCategories(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.menu.listCategories(ctx, query);
  }

  @Post('categories')
  createCategory(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.menu.createCategory(ctx, body);
  }

  @Patch('categories/:id')
  updateCategory(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.menu.updateCategory(ctx, id, body);
  }

  @Delete('categories/:id')
  deleteCategory(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.menu.deleteCategory(ctx, id);
  }

  // items
  @Get('items')
  listItems(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.menu.listItems(ctx, query);
  }

  @Post('items')
  createItem(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.menu.createItem(ctx, body);
  }

  @Get('items/:id')
  getItem(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.menu.getItem(ctx, id);
  }

  @Patch('items/:id')
  updateItem(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.menu.updateItem(ctx, id, body);
  }

  @Delete('items/:id')
  deleteItem(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.menu.deleteItem(ctx, id);
  }

  @Post('items/:id/outlet-settings')
  setOutletSetting(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.menu.setOutletSetting(ctx, id, body);
  }

  // modifier groups
  @Get('modifier-groups')
  listModifierGroups(@CurrentAuth() ctx: AuthContext) {
    return this.menu.listModifierGroups(ctx);
  }

  @Post('modifier-groups')
  createModifierGroup(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.menu.createModifierGroup(ctx, body);
  }

  @Patch('modifier-groups/:id')
  updateModifierGroup(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.menu.updateModifierGroup(ctx, id, body);
  }

  @Delete('modifier-groups/:id')
  deleteModifierGroup(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.menu.deleteModifierGroup(ctx, id);
  }

  // stations & routing
  @Get('stations')
  listStations(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.menu.listStations(ctx, query);
  }

  @Post('stations')
  createStation(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.menu.createStation(ctx, body);
  }

  @Get('stations/:id')
  getStation(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.menu.getStation(ctx, id);
  }

  @Patch('stations/:id')
  updateStation(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.menu.updateStation(ctx, id, body);
  }

  @Delete('stations/:id')
  deleteStation(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.menu.deleteStation(ctx, id);
  }

  @Get('station-routes')
  getStationRoutes(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.menu.getStationRoutes(ctx, query);
  }

  @Post('station-routes')
  setStationRoutes(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.menu.setStationRoutes(ctx, body);
  }
}
