import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { mkdirSync } from 'node:fs';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { TransformInterceptor } from './common/interceptors/transform.interceptor';
import { allowedWebOrigins } from './common/origins';
import { StorageService } from './common/storage/storage.service';

// Load local .env in development when present; production env vars take precedence.
const envFile = resolve(process.cwd(), '.env');
if (existsSync(envFile) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envFile);
}

async function bootstrap(): Promise<void> {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: true });
  const origins = allowedWebOrigins();

  app.use(cookieParser());
  app.setGlobalPrefix(process.env.API_PREFIX || 'api/v1');
  app.enableCors({
    origin: origins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-outlet-id', 'x-requested-with'],
  });
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new TransformInterceptor());
  app.enableShutdownHooks();

  const storage = app.get(StorageService);
  if (storage.isSupabaseConfigured()) {
    logger.log(`Storage driver: Supabase Storage (bucket: ${storage.supabaseBucket()})`);
    app.getHttpAdapter().getInstance().get('/uploads/:folder/:file', async (req: any, res: any, next: any) => {
      try {
        const parsed = storage.validateObjectPath(String(req.params.folder || ''), String(req.params.file || ''));
        if (!parsed) return res.status(400).json({ error: { code: 'INVALID_PATH', message: 'Invalid file path' } });
        const signedUrl = await storage.createSignedUrl(parsed.objectPath, 3600);
        if (!signedUrl) return next();
        return res.redirect(302, signedUrl);
      } catch {
        return next();
      }
    });
  } else {
    logger.log('Storage driver: local disk (set SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY for Supabase Storage)');
  }

  const uploadDir = resolve(process.cwd(), process.env.UPLOAD_DIR || './uploads');
  mkdirSync(uploadDir, { recursive: true });
  app.useStaticAssets(uploadDir, { prefix: '/uploads/', index: false, dotfiles: 'deny' });

  const port = Number(process.env.PORT || 4000);
  await app.listen(port);
  logger.log(`ROMS API listening on http://localhost:${port}/api/v1`);
}

void bootstrap();
