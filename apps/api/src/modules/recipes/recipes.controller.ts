import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { AuthContext, CurrentAuth } from '../../common/auth/auth-context';
import { RecipesService } from './recipes.service';

@Controller('recipes')
export class RecipesController {
  constructor(private readonly recipes: RecipesService) {}

  @Get()
  list(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.recipes.list(ctx, query);
  }

  @Post()
  create(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.recipes.create(ctx, body);
  }

  @Get('by-menu-item/:menuItemId')
  byMenuItem(@CurrentAuth() ctx: AuthContext, @Param('menuItemId') menuItemId: string) {
    return this.recipes.byMenuItem(ctx, menuItemId);
  }

  @Get(':id')
  get(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.recipes.get(ctx, id);
  }

  @Post(':id/versions')
  createVersion(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.recipes.createVersion(ctx, id, body);
  }
}
