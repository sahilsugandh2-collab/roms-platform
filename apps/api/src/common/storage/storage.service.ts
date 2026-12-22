import { Injectable, Logger } from '@nestjs/common';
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

const SAFE_SEGMENT = /^[a-z0-9_-]+$/i;
const SAFE_FILENAME = /^[a-z0-9][a-z0-9._-]*$/i;

export type StorageDriver = 'supabase' | 'local';

export interface StoredFile {
  url: string;
  fileName: string;
  originalName: string;
  mimeType: string;
  size: number;
  driver: StorageDriver;
}

/**
 * File storage abstraction.
 * - Uses **Supabase Storage** (private bucket, signed URL redirect) when
 *   `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are configured.
 * - Falls back to local disk (`UPLOAD_DIR`) for offline/local development.
 *
 * Saved URLs always use the stable `/uploads/<folder>/<fileName>` path so
 * database records never store expiring signed URLs and all existing module
 * validators continue to work identically.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);

  uploadRoot(): string {
    return resolve(process.cwd(), process.env.UPLOAD_DIR || './uploads');
  }

  private supabaseUrl(): string {
    return (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  }

  private supabaseKey(): string {
    return (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  }

  supabaseBucket(): string {
    return (process.env.SUPABASE_STORAGE_BUCKET || 'roms-uploads').trim() || 'roms-uploads';
  }

  driver(): StorageDriver {
    return this.supabaseUrl() && this.supabaseKey() ? 'supabase' : 'local';
  }

  isSupabaseConfigured(): boolean {
    return this.driver() === 'supabase';
  }

  getStatus() {
    const active = this.driver();
    return {
      driver: active,
      bucket: active === 'supabase' ? this.supabaseBucket() : null,
      configured: active === 'supabase',
    };
  }

  validateObjectPath(folder: string, fileName: string): { safeFolder: string; safeFileName: string; objectPath: string } | null {
    if (!SAFE_SEGMENT.test(folder) || !SAFE_FILENAME.test(fileName) || fileName.includes('..')) {
      return null;
    }
    return {
      safeFolder: folder,
      safeFileName: fileName,
      objectPath: `${folder}/${fileName}`,
    };
  }

  async save(buffer: Buffer, originalName: string, mimeType: string, folder = 'general'): Promise<StoredFile> {
    const ext = ALLOWED_MIME[mimeType];
    if (!ext) badRequest('Unsupported file type. Allowed: JPG, PNG, WEBP, GIF, PDF.', 'UNSUPPORTED_FILE_TYPE');
    const maxMb = Number(process.env.MAX_UPLOAD_MB || 10);
    if (buffer.length > maxMb * 1024 * 1024) badRequest(`File exceeds the ${maxMb} MB limit`, 'FILE_TOO_LARGE');

    const safeFolder = SAFE_SEGMENT.test(folder) ? folder : 'general';
    const fileName = `${randomUUID()}${ext || extname(originalName)}`;
    const objectPath = `${safeFolder}/${fileName}`;

    if (this.isSupabaseConfigured()) {
      await this.uploadToSupabase(objectPath, buffer, mimeType);
      return {
        url: `/uploads/${objectPath}`,
        fileName,
        originalName,
        mimeType,
        size: buffer.length,
        driver: 'supabase',
      };
    }

    const dir = join(this.uploadRoot(), safeFolder);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, fileName), buffer);
    return {
      url: `/uploads/${objectPath}`,
      fileName,
      originalName,
      mimeType,
      size: buffer.length,
      driver: 'local',
    };
  }

  private async uploadToSupabase(objectPath: string, buffer: Buffer, mimeType: string): Promise<void> {
    const url = `${this.supabaseUrl()}/storage/v1/object/${encodeURIComponent(this.supabaseBucket())}/${objectPath}`;
    const key = this.supabaseKey();
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': mimeType,
        'x-upsert': 'false',
      },
      body: new Uint8Array(buffer),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      this.logger.error(`Supabase Storage upload failed (${res.status}) for ${objectPath}: ${body.slice(0, 300)}`);
      throw new Error(`Supabase Storage upload failed (HTTP ${res.status})`);
    }
  }

  /** Creates a short-lived signed read URL for an object in the private Supabase Storage bucket. */
  async createSignedUrl(objectPath: string, expiresInSeconds = 3600): Promise<string | null> {
    if (!this.isSupabaseConfigured()) return null;
    const baseUrl = this.supabaseUrl();
    const bucket = encodeURIComponent(this.supabaseBucket());
    const key = this.supabaseKey();

    const res = await fetch(`${baseUrl}/storage/v1/object/sign/${bucket}/${objectPath}`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ expiresIn: expiresInSeconds }),
    });

    if (!res.ok) {
      if (res.status !== 404 && res.status !== 400) {
        const body = await res.text().catch(() => '');
        this.logger.warn(`Supabase sign URL failed (${res.status}) for ${objectPath}: ${body.slice(0, 200)}`);
      }
      return null;
    }

    const data = (await res.json()) as { signedURL?: string; signedUrl?: string };
    const signedPath = data.signedURL ?? data.signedUrl;
    if (!signedPath) return null;
    return signedPath.startsWith('http') ? signedPath : `${baseUrl}/storage/v1${signedPath}`;
  }
}
