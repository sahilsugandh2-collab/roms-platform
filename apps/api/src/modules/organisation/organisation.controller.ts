import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { AuthContext, CurrentAuth } from '../../common/auth/auth-context';
import { OrganisationService } from './organisation.service';
import { UsersService } from './users.service';

@Controller()
export class OrganisationController {
  constructor(private readonly org: OrganisationService) {}

  @Get('organization')
  getOrganization(@CurrentAuth() ctx: AuthContext) {
    return this.org.getOrganization(ctx);
  }

  @Patch('organization')
  updateOrganization(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.org.updateOrganization(ctx, body);
  }

  @Get('outlets')
  listOutlets(@CurrentAuth() ctx: AuthContext) {
    return this.org.listOutlets(ctx);
  }

  @Post('outlets')
  createOutlet(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.org.createOutlet(ctx, body);
  }

  @Get('outlets/:id')
  getOutlet(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.org.getOutlet(ctx, id);
  }

  @Patch('outlets/:id')
  updateOutlet(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.org.updateOutlet(ctx, id, body);
  }

  @Patch('outlets/:id/settings')
  updateOutletSettings(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.org.updateOutletSettings(ctx, id, body);
  }
}

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list(@CurrentAuth() ctx: AuthContext, @Query() query: Record<string, any>) {
    return this.users.list(ctx, query);
  }

  @Post()
  create(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.users.create(ctx, body);
  }

  @Patch(':id')
  update(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.users.update(ctx, id, body);
  }

  @Post(':id/reset-password')
  resetPassword(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.users.resetPassword(ctx, id, body);
  }
}

@Controller('roles')
export class RolesController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list(@CurrentAuth() ctx: AuthContext) {
    return this.users.listRoles(ctx);
  }

  @Post()
  create(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.users.createRole(ctx, body);
  }

  @Patch(':id')
  update(@CurrentAuth() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.users.updateRole(ctx, id, body);
  }

  @Delete(':id')
  remove(@CurrentAuth() ctx: AuthContext, @Param('id') id: string) {
    return this.users.deleteRole(ctx, id);
  }
}

@Controller('permissions')
export class PermissionsController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list(@CurrentAuth() ctx: AuthContext) {
    return this.users.listPermissions(ctx);
  }
}
