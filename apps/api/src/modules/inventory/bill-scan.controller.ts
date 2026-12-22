import { Body, Controller, Get, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { AuthContext, CurrentAuth } from '../../common/auth/auth-context';
import { BillScanService } from './bill-scan.service';

@Controller('inventory/bill-scan')
export class BillScanController {
  constructor(private readonly billScan: BillScanService) {}

  @Get('status')
  status(@CurrentAuth() ctx: AuthContext) {
    return this.billScan.status(ctx);
  }

  @Post('demo')
  demo(@CurrentAuth() ctx: AuthContext) {
    return this.billScan.demo(ctx);
  }

  @Post('analyze')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: Number(process.env.MAX_UPLOAD_MB || 10) * 1024 * 1024 },
    }),
  )
  analyze(
    @CurrentAuth() ctx: AuthContext,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { useDemo?: string },
  ) {
    return this.billScan.analyze(ctx, file, body?.useDemo);
  }

  @Post('apply')
  apply(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    return this.billScan.apply(ctx, body);
  }
}
