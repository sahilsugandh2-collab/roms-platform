import { BadRequestException, Controller, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { CurrentAuth, AuthContext } from './auth/auth-context';
import { StorageService } from './storage/storage.service';

@Controller('uploads')
export class UploadController {
  constructor(private readonly storage: StorageService) {}

  /**
   * Generic authenticated upload endpoint for receipts, task evidence and checklist photos.
   * Returns a URL served from /uploads/... (static). Access control is applied by the
   * business module that attaches the URL to a record.
   */
  @Post()
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: Number(process.env.MAX_UPLOAD_MB || 10) * 1024 * 1024 } }))
  async upload(@UploadedFile() file: Express.Multer.File, @CurrentAuth() _ctx: AuthContext) {
    if (!file) throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Attach a file in the "file" field' });
    const folder = 'general';
    const saved = await this.storage.save(file.buffer, file.originalname, file.mimetype, folder);
    return { url: saved.url, fileName: saved.originalName, mimeType: saved.mimeType, size: saved.size };
  }
}
