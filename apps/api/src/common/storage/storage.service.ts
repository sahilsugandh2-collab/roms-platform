import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { badRequest } from '../errors';

const ALLOWED_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'application/pdf': '.pdf',
};

export interface StoredFile {
  url: string;
  fileName: string;
  originalName: string;
  mimeType: string;
  size: number;
}

/**
 * File storage abstraction. Local disk driver is used by default (UPLOAD_DIR).
 * An S3-compatible driver can be plugged in behind this interface in production.
 */
@Injectable()
export class StorageService {
  uploadRoot(): string {
    return resolve(process.cwd(), process.env.UPLOAD_DIR || './uploads');
  }

  async save(buffer: Buffer, originalName: string, mimeType: string, folder = 'general'): Promise<StoredFile> {
    const ext = ALLOWED_MIME[mimeType];
    if (!ext) badRequest('Unsupported file type. Allowed: JPG, PNG, WEBP, GIF, PDF.', 'UNSUPPORTED_FILE_TYPE');
    const maxMb = Number(process.env.MAX_UPLOAD_MB || 10);
    if (buffer.length > maxMb * 1024 * 1024) badRequest(`File exceeds the ${maxMb} MB limit`, 'FILE_TOO_LARGE');
    const safeFolder = /^[a-z0-9_-]+$/i.test(folder) ? folder : 'general';
    const dir = join(this.uploadRoot(), safeFolder);
    await mkdir(dir, { recursive: true });
    const fileName = `${randomUUID()}${ext || extname(originalName)}`;
    await writeFile(join(dir, fileName), buffer);
    return {
      url: `/uploads/${safeFolder}/${fileName}`,
      fileName,
      originalName,
      mimeType,
      size: buffer.length,
    };
  }
}
