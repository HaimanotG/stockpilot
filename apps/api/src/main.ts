import 'reflect-metadata';
import './config/env';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import express from 'express';
import { AppModule } from './app.module';
import { appConfig } from './config/app-config';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: false });
  const logger = new Logger('Bootstrap');

  app.set('trust proxy', 1);
  app.use(cookieParser());
  app.use(express.json({ limit: '2mb' }));
  app.setGlobalPrefix('api');
  app.enableCors({
    origin: [appConfig.webUrl, 'http://localhost:3000', 'http://127.0.0.1:3000'],
    credentials: true,
  });
  app.enableShutdownHooks();

  await app.listen(appConfig.port);
  logger.log(`StockPilot API listening on ${appConfig.apiUrl} (ai=${appConfig.gemini.apiKey ? 'gemini' : 'template'}, google=${appConfig.google.mode})`);
}

bootstrap().catch((error) => {
  // eslint-disable-next-line no-console
  console.error('Failed to start API', error);
  process.exit(1);
});
