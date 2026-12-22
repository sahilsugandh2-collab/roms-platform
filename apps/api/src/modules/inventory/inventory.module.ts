import { Module } from '@nestjs/common';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import { StockLedgerService } from './stock-ledger.service';
import { BillScanController } from './bill-scan.controller';
import { BillScanService } from './bill-scan.service';
import { BillScanAiService } from './bill-scan-ai.service';

@Module({
  controllers: [InventoryController, BillScanController],
  providers: [InventoryService, StockLedgerService, BillScanService, BillScanAiService],
  exports: [InventoryService, StockLedgerService, BillScanService],
})
export class InventoryModule {}
