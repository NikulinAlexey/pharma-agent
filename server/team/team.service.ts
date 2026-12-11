import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Role } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma.service';
import { MailService } from '../mail.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, canManage } from '../common/auth';
import { StorageService } from '../storage.service';

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

@Injectable()
export class TeamService {
  constructor(private prisma: PrismaService, private mail: MailService, private audit: AuditService, private storage: StorageService) {}

  manager(user: AuthUser) {
    if (!canManage(user)) throw new ForbiddenException('Недостаточно прав');
  }

  async list(user: AuthUser) {
    return this.prisma.membership.findMany({ where: { companyId: user.membership.companyId }, include: { user: { select: { email: true, emailVerifiedAt: true } } }, orderBy: { createdAt: 'asc' } });
  }

  async activeInvite(companyId: string) {
    const invite = await this.prisma.inviteLink.findFirst({ where: { companyId, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, orderBy: { createdAt: 'desc' } });
    if (!invite) return null;
    return { ...invite, url: `${process.env.APP_URL || 'http://localhost:3000'}/join/${invite.token}` };
  }

  async replaceInvite(user: AuthUser, expiresInDays?: number) {
    this.manager(user);
    const companyId = user.membership.companyId;
    const invite = await this.prisma.$transaction(async (tx) => {
      await tx.inviteLink.updateMany({ where: { companyId, revokedAt: null }, data: { revokedAt: new Date() } });
      return tx.inviteLink.create({ data: { companyId, token: randomBytes(24).toString('base64url'), createdById: user.id, expiresAt: expiresInDays ? new Date(Date.now() + expiresInDays * 86400000) : null } });
    });
    await this.audit.write(companyId, user.id, 'invite.replaced', 'invite', invite.id, { expiresAt: invite.expiresAt });
    return { ...invite, url: `${process.env.APP_URL || 'http://localhost:3000'}/join/${invite.token}` };
  }

  async revokeInvite(user: AuthUser) {
    this.manager(user);
    await this.prisma.inviteLink.updateMany({ where: { companyId: user.membership.companyId, revokedAt: null }, data: { revokedAt: new Date() } });
    await this.audit.write(user.membership.companyId, user.id, 'invite.revoked', 'company', user.membership.companyId);
    return { ok: true };
  }

  async publicInvite(token: string) {
    const invite = await this.prisma.inviteLink.findUnique({ where: { token }, include: { company: { select: { name: true, deletedAt: true } } } });
    if (!invite || invite.revokedAt || (invite.expiresAt && invite.expiresAt < new Date()) || invite.company.deletedAt) throw new NotFoundException('Приглашение недействительно или истекло');
    return { companyName: invite.company.name };
  }

  async registerByInvite(token: string, input: { email: string; password: string; fullName: string; position: string; phone?: string; city?: string; regionWork?: string }) {
    const invite = await this.prisma.inviteLink.findUnique({ where: { token }, include: { company: true } });
    if (!invite || invite.revokedAt || (invite.expiresAt && invite.expiresAt < new Date()) || invite.company.deletedAt) throw new NotFoundException('Приглашение недействительно или истекло');
    if (input.password.length < 8) throw new BadRequestException('Пароль должен содержать не менее 8 символов');
    const email = input.email.trim().toLowerCase();
    if (await this.prisma.user.findUnique({ where: { email } })) throw new ConflictException('Этот email уже зарегистрирован. Для другой компании нужен отдельный аккаунт.');
    const result = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({ data: { email, passwordHash: await bcrypt.hash(input.password, 12) } });
      const membership = await tx.membership.create({ data: { userId: user.id, companyId: invite.companyId, role: 'EMPLOYEE', status: 'PENDING', fullName: input.fullName.trim(), position: input.position.trim(), phone: input.phone?.trim() || '', city: input.city?.trim() || '', regionWork: input.regionWork?.trim() || '' } });
      const managers = await tx.membership.findMany({ where: { companyId: invite.companyId, role: { in: ['OWNER', 'ADMIN'] }, status: 'ACTIVE' } });
      await tx.notification.createMany({ data: managers.map((manager) => ({ userId: manager.userId, title: 'Новая заявка на вступление', body: `${membership.fullName} хочет присоединиться к компании.` })) });
      await tx.auditLog.create({ data: { companyId: invite.companyId, actorUserId: user.id, action: 'membership.requested', entityType: 'membership', entityId: membership.id } });
      return { user, membership };
    });
    const rawToken = randomBytes(32).toString('base64url');
    await this.prisma.emailToken.create({ data: { userId: result.user.id, type: 'VERIFY_EMAIL', tokenHash: hashToken(rawToken), expiresAt: new Date(Date.now() + 48 * 3600000) } });
    await this.mail.send(email, 'Подтвердите email — Pharma Agent', `${process.env.APP_URL || 'http://localhost:3000'}/verify-email?token=${rawToken}`);
    return { message: 'Заявка отправлена. Подтвердите email и дождитесь решения руководителя.' };
  }

  async approve(user: AuthUser, membershipId: string, approve: boolean) {
    this.manager(user);
    const membership = await this.prisma.membership.findFirst({ where: { id: membershipId, companyId: user.membership.companyId, status: 'PENDING' } });
    if (!membership) throw new NotFoundException('Заявка не найдена');
    if (approve) {
      await this.prisma.membership.update({ where: { id: membership.id }, data: { status: 'ACTIVE' } });
      await this.prisma.notification.create({ data: { userId: membership.userId, title: 'Заявка подтверждена', body: `Вам открыт доступ к ${user.membership.company.name}.` } });
    } else {
      await this.prisma.membership.delete({ where: { id: membership.id } });
      await this.prisma.user.delete({ where: { id: membership.userId } });
    }
    await this.audit.write(user.membership.companyId, user.id, approve ? 'membership.approved' : 'membership.rejected', 'membership', membershipId);
    return { ok: true };
  }

  async changeRole(user: AuthUser, membershipId: string, role: Role) {
    this.manager(user);
    if (role === 'OWNER') throw new BadRequestException('Для передачи владения используйте отдельное действие');
    const target = await this.prisma.membership.findFirst({ where: { id: membershipId, companyId: user.membership.companyId } });
    if (!target || target.role === 'OWNER') throw new BadRequestException('Нельзя изменить эту роль');
    if (user.membership.role === 'ADMIN' && target.role === 'ADMIN') throw new ForbiddenException('Администратор не может менять другого администратора');
    await this.prisma.membership.update({ where: { id: membershipId }, data: { role } });
    await this.audit.write(user.membership.companyId, user.id, 'membership.role_changed', 'membership', membershipId, { role });
    return { ok: true };
  }

  async deactivate(user: AuthUser, membershipId: string, active: boolean) {
    this.manager(user);
    const target = await this.prisma.membership.findFirst({ where: { id: membershipId, companyId: user.membership.companyId } });
    if (!target || target.role === 'OWNER') throw new BadRequestException('Нельзя деактивировать владельца');
    if (user.membership.role === 'ADMIN' && target.role === 'ADMIN') throw new ForbiddenException('Администратор не может деактивировать другого администратора');
    await this.prisma.$transaction([
      this.prisma.membership.update({ where: { id: membershipId }, data: { status: active ? 'ACTIVE' : 'DEACTIVATED' } }),
      ...(active ? [] : [this.prisma.session.deleteMany({ where: { userId: target.userId } })]),
    ]);
    await this.audit.write(user.membership.companyId, user.id, active ? 'membership.restored' : 'membership.deactivated', 'membership', membershipId);
    return { ok: true };
  }

  async transferOwnership(user: AuthUser, membershipId: string, password: string) {
    if (user.membership.role !== 'OWNER' || !(await bcrypt.compare(password, user.passwordHash))) throw new UnauthorizedException('Действие доступно владельцу после подтверждения паролем');
    const target = await this.prisma.membership.findFirst({ where: { id: membershipId, companyId: user.membership.companyId, status: 'ACTIVE', role: { not: 'OWNER' } } });
    if (!target) throw new NotFoundException('Активный участник не найден');
    await this.prisma.$transaction([
      this.prisma.membership.update({ where: { id: user.membership.id }, data: { role: 'ADMIN' } }),
      this.prisma.membership.update({ where: { id: membershipId }, data: { role: 'OWNER' } }),
    ]);
    await this.audit.write(user.membership.companyId, user.id, 'company.ownership_transferred', 'membership', membershipId);
    return { ok: true };
  }

  async scheduleDeletion(user: AuthUser, companyName: string, password: string) {
    if (user.membership.role !== 'OWNER' || !(await bcrypt.compare(password, user.passwordHash))) throw new UnauthorizedException('Неверный пароль или недостаточно прав');
    if (companyName.trim() !== user.membership.company.name) throw new BadRequestException('Название компании не совпадает');
    const now = new Date();
    await this.prisma.company.update({ where: { id: user.membership.companyId }, data: { deletedAt: now, deleteAfter: new Date(now.getTime() + 30 * 86400000) } });
    await this.audit.write(user.membership.companyId, user.id, 'company.deletion_scheduled', 'company', user.membership.companyId);
    return { ok: true };
  }

  async restoreCompany(user: AuthUser) {
    if (user.membership.role !== 'OWNER') throw new ForbiddenException('Только владелец может отменить удаление');
    await this.prisma.company.update({ where: { id: user.membership.companyId }, data: { deletedAt: null, deleteAfter: null } });
    await this.audit.write(user.membership.companyId, user.id, 'company.restored', 'company', user.membership.companyId);
    return { ok: true };
  }

  async purgeExpiredCompanies() {
    const companies = await this.prisma.company.findMany({ where: { deleteAfter: { lte: new Date() } }, select: { id: true } });
    for (const company of companies) {
      await this.prisma.company.delete({ where: { id: company.id } });
      await this.storage.removeCompany(company.id);
    }
  }
}
