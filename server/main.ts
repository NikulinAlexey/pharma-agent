import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import path from 'node:path';
import { AppModule } from './app.module';
import { TeamService } from './team/team.service';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');
  app.use(helmet({ contentSecurityPolicy: process.env.NODE_ENV === 'production' ? undefined : false }));
  app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  if (process.env.NODE_ENV === 'production') {
    const publicDir = path.resolve(process.cwd(), 'dist/public');
    app.use(express.static(publicDir));
    app.use((request: Request, response: Response, next: NextFunction) => {
      const isApi = request.path === '/api' || request.path.startsWith('/api/');
      if (isApi || !['GET', 'HEAD'].includes(request.method)) return next();
      response.sendFile('index.html', { root: publicDir });
    });
  }
  if (process.env.TRUST_PROXY === 'true') app.getHttpAdapter().getInstance().set('trust proxy', 1);
  const port = Number(process.env.PORT || (process.env.NODE_ENV === 'production' ? 3000 : 3001));
  await app.listen(port, '0.0.0.0');
  const team = app.get(TeamService);
  const purgeExpired = () => team.purgeExpiredCompanies().catch((error) => console.error('Company purge failed', error));
  void purgeExpired();
  setInterval(() => void purgeExpired(), 6 * 3600000).unref();
  console.log(`Pharma Agent API: http://localhost:${port}/api/health`);
}
void bootstrap();
