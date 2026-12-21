import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { CoreModule } from './common/core.module';
import { AuthGuard } from './common/auth/auth.guard';
import { AuthModule } from './modules/auth/auth.module';
import { OrganisationModule } from './modules/organisation/organisation.module';
import { MenuModule } from './modules/menu/menu.module';
import { TablesModule } from './modules/tables/tables.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { RecipesModule } from './modules/recipes/recipes.module';
import { OrdersModule } from './modules/orders/orders.module';
import { KitchenModule } from './modules/kitchen/kitchen.module';
import { ProcurementModule } from './modules/procurement/procurement.module';
import { TasksModule } from './modules/tasks/tasks.module';
import { WorkforceModule } from './modules/workforce/workforce.module';
import { FinanceModule } from './modules/finance/finance.module';
import { QualityModule } from './modules/quality/quality.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { ReportsModule } from './modules/reports/reports.module';
import { QrModule } from './modules/qr/qr.module';

@Module({
  imports: [
    CoreModule,
    AuthModule,
    OrganisationModule,
    MenuModule,
    TablesModule,
    InventoryModule,
    RecipesModule,
    OrdersModule,
    KitchenModule,
    ProcurementModule,
    TasksModule,
    WorkforceModule,
    FinanceModule,
    QualityModule,
    NotificationsModule,
    ReportsModule,
    QrModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}
