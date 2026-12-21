import { Module } from '@nestjs/common';
import { OrganisationController, PermissionsController, RolesController, UsersController } from './organisation.controller';
import { OrganisationService } from './organisation.service';
import { UsersService } from './users.service';

@Module({
  controllers: [OrganisationController, UsersController, RolesController, PermissionsController],
  providers: [OrganisationService, UsersService],
})
export class OrganisationModule {}
