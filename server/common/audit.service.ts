import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async write(companyId: string, actorUserId: string | null, action: string, entityType: string, entityId?: string, metadata?: Prisma.InputJsonValue) {
    await this.prisma.auditLog.create({
      data: { companyId, actorUserId, action, entityType, entityId, metadata },
    });
  }
}
