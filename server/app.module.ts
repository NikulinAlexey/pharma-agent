import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { PrismaService } from './prisma.service';
import { StorageService } from './storage.service';
import { MailService } from './mail.service';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { SessionGuard } from './auth/session.guard';
import { TeamController } from './team/team.controller';
import { TeamService } from './team/team.service';
import { ImportController } from './imports/import.controller';
import { ImportService } from './imports/import.service';
import { AnalyticsController } from './analytics/analytics.controller';
import { AnalyticsService } from './analytics/analytics.service';
import { MapController } from './map/map.controller';
import { MapService } from './map/map.service';
import { ActivityController } from './common/activity.controller';
import { AuditService } from './common/audit.service';
import { HealthController } from './health.controller';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 120 }]),
  ],
  controllers: [HealthController, AuthController, TeamController, ImportController, AnalyticsController, MapController, ActivityController],
  providers: [PrismaService, StorageService, MailService, AuditService, AuthService, TeamService, ImportService, AnalyticsService, MapService, SessionGuard, Reflector, { provide: APP_GUARD, useClass: ThrottlerGuard }, { provide: APP_GUARD, useClass: SessionGuard }],
})
export class AppModule {}
