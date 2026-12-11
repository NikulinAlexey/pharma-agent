import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma.service';
import { IS_PUBLIC } from '../common/auth';

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService, private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [context.getHandler(), context.getClass()]);
    const request = context.switchToHttp().getRequest();
    const token = request.cookies?.pharma_session;
    if (!token) {
      if (isPublic) return true;
      throw new UnauthorizedException('Войдите в аккаунт');
    }
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const session = await this.prisma.session.findFirst({
      where: { tokenHash, expiresAt: { gt: new Date() } },
      include: { user: { include: { membership: { include: { company: true } } } } },
    });
    if (!session?.user.membership || session.user.membership.status !== 'ACTIVE') {
      if (isPublic) return true;
      throw new UnauthorizedException('Сессия недействительна или доступ ещё не подтверждён');
    }
    request.user = session.user;
    request.sessionId = session.id;
    return true;
  }
}
