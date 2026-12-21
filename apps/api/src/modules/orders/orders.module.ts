import { Module } from '@nestjs/common';
import { OrdersController, CashController } from './orders.controller';
import { OrdersService } from './orders.service';
import { CashService } from './cash.service';
import { OrderWorkflowService } from './workflow.service';
import { StockLedgerService } from '../inventory/stock-ledger.service';

@Module({
  controllers: [OrdersController, CashController],
  providers: [OrdersService, CashService, OrderWorkflowService, StockLedgerService],
  exports: [OrdersService, OrderWorkflowService],
})
export class OrdersModule {}
