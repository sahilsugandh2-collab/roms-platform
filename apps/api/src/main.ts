import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { TransformInterceptor } from './common/interceptors/transform.interceptor';
import { allowedWebOrigins } from './common/origins';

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

  const uploadDir = resolve(process.cwd(), process.env.UPLOAD_DIR || './uploads');
  mkdirSync(uploadDir, { recursive: true });
  app.useStaticAssets(uploadDir, { prefix: '/uploads/', index: false, dotfiles: 'deny' });

  const port = Number(process.env.PORT || 4000);
  await app.listen(port);
  logger.log(`ROMS API listening on http://localhost:${port}/api/v1`);
}

void bootstrap();
