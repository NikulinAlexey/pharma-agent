import { Controller, ForbiddenException, Get, Param, Post, Query } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { canManage, CurrentUser } from './auth';
import type { AuthUser } from './auth';

@Controller()
export class ActivityController {
  constructor(private prisma: PrismaService) {}

  @Get('notifications')
  notifications(@CurrentUser() user: AuthUser) {
    return this.prisma.notification.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 50 });
  }

  @Post('notifications/:id/read')
  async read(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.prisma.notification.updateMany({ where: { id, userId: user.id }, data: { readAt: new Date() } });
    return { ok: true };
  }

  @Get('audit')
  audit(@CurrentUser() user: AuthUser, @Query('take') take?: string) {
    if (!canManage(user)) throw new ForbiddenException('Журнал доступен владельцу и администраторам');
    return this.prisma.auditLog.findMany({ where: { companyId: user.membership.companyId }, orderBy: { createdAt: 'desc' }, take: Math.min(Number(take) || 100, 500) });
  }
}
