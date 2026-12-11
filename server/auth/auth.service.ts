import { BadRequestException, ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import type { AuthUser } from '../common/auth';
import { EmailTokenType } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma.service';
import { MailService } from '../mail.service';
import { StorageService } from '../storage.service';
import { AuditService } from '../common/audit.service';

const normalizeEmail = (email: string) => email.trim().toLowerCase();
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

@Injectable()
export class AuthService {
  constructor(private prisma: PrismaService, private mail: MailService, private storage: StorageService, private audit: AuditService) {}

  private password(password: string) {
    if (password.length < 8) throw new BadRequestException('Пароль должен содержать не менее 8 символов');
  }

  async createSession(userId: string) {
    const token = randomBytes(32).toString('base64url');
    const days = Number(process.env.SESSION_DAYS || 30);
    await this.prisma.session.create({ data: { userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + days * 86400000) } });
    return { token, days };
  }

  private async emailToken(userId: string, type: EmailTokenType) {
    const token = randomBytes(32).toString('base64url');
    const hours = type === 'VERIFY_EMAIL' ? 48 : 1;
    await this.prisma.emailToken.create({ data: { userId, type, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + hours * 3600000) } });
    return token;
  }

  async registerCompany(input: { companyName: string; inn: string; fullName: string; email: string; password: string }) {
    this.password(input.password);
    if (!/^(?:\d{10}|\d{12})$/.test(input.inn)) throw new BadRequestException('ИНН должен содержать 10 или 12 цифр');
    const email = normalizeEmail(input.email);
    if (await this.prisma.user.findUnique({ where: { email } })) throw new ConflictException('Этот email уже зарегистрирован');
    const result = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({ data: { email, passwordHash: await bcrypt.hash(input.password, 12) } });
      const company = await tx.company.create({ data: { name: input.companyName.trim(), inn: input.inn } });
      await tx.membership.create({ data: { userId: user.id, companyId: company.id, role: 'OWNER', status: 'ACTIVE', fullName: input.fullName.trim(), position: 'Владелец' } });
      await tx.inviteLink.create({ data: { companyId: company.id, token: randomBytes(24).toString('base64url'), createdById: user.id } });
      await tx.auditLog.create({ data: { companyId: company.id, actorUserId: user.id, action: 'company.created', entityType: 'company', entityId: company.id } });
      return { user, company };
    });
    await this.storage.copyMapTemplate(result.company.id);
    const token = await this.emailToken(result.user.id, 'VERIFY_EMAIL');
    await this.mail.send(email, 'Подтвердите email — Pharma Agent', `${process.env.APP_URL || 'http://localhost:3000'}/verify-email?token=${token}`);
    return { message: 'Компания создана. Проверьте почту и подтвердите email.' };
  }

  async login(emailValue: string, password: string) {
    const user = await this.prisma.user.findUnique({ where: { email: normalizeEmail(emailValue) }, include: { membership: true } });
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) throw new UnauthorizedException('Неверный email или пароль');
    if (!user.emailVerifiedAt) throw new UnauthorizedException('Сначала подтвердите email по ссылке из письма');
    if (!user.membership) throw new UnauthorizedException('Аккаунт не привязан к компании');
    if (user.membership.status === 'PENDING') throw new UnauthorizedException('Заявка ожидает подтверждения владельца или администратора');
    if (user.membership.status === 'DEACTIVATED') throw new UnauthorizedException('Доступ сотрудника деактивирован');
    return this.createSession(user.id);
  }

  async logout(sessionId: string) {
    await this.prisma.session.deleteMany({ where: { id: sessionId } });
  }

  async useToken(rawToken: string, type: EmailTokenType) {
    const record = await this.prisma.emailToken.findFirst({ where: { tokenHash: hashToken(rawToken), type, usedAt: null, expiresAt: { gt: new Date() } } });
    if (!record) throw new BadRequestException('Ссылка недействительна или истекла');
    await this.prisma.emailToken.update({ where: { id: record.id }, data: { usedAt: new Date() } });
    return record;
  }

  async updateProfile(user: AuthUser, input: { fullName?: string; position?: string; phone?: string; city?: string; regionWork?: string }) {
    const data = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined).map(([key, value]) => [key, typeof value === 'string' ? value.trim() : value]));
    await this.prisma.membership.update({ where: { id: user.membership.id }, data });
    await this.audit.write(user.membership.companyId, user.id, 'profile.updated', 'membership', user.membership.id, { fields: Object.keys(data) });
    return { ok: true };
  }

  async changePassword(user: AuthUser, currentPassword: string, newPassword: string) {
    if (!(await bcrypt.compare(currentPassword, user.passwordHash))) throw new UnauthorizedException('Текущий пароль указан неверно');
    this.password(newPassword);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash(newPassword, 12) } }),
      this.prisma.session.deleteMany({ where: { userId: user.id } }),
    ]);
    await this.audit.write(user.membership.companyId, user.id, 'profile.password_changed', 'user', user.id);
    return { message: 'Пароль изменён. Войдите снова с новым паролем.' };
  }

  async changeEmail(user: AuthUser, emailValue: string, currentPassword: string) {
    if (!(await bcrypt.compare(currentPassword, user.passwordHash))) throw new UnauthorizedException('Текущий пароль указан неверно');
    const email = normalizeEmail(emailValue);
    if (email === user.email) throw new BadRequestException('Укажите новый email');
    if (await this.prisma.user.findUnique({ where: { email } })) throw new ConflictException('Этот email уже зарегистрирован');
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: user.id }, data: { email, emailVerifiedAt: null } }),
      this.prisma.session.deleteMany({ where: { userId: user.id } }),
    ]);
    const token = await this.emailToken(user.id, 'VERIFY_EMAIL');
    await this.mail.send(email, 'Подтвердите новый email — Pharma Agent', `${process.env.APP_URL || 'http://localhost:3000'}/verify-email?token=${token}`);
    await this.audit.write(user.membership.companyId, user.id, 'profile.email_changed', 'user', user.id);
    return { message: 'Письмо отправлено на новый адрес. Подтвердите email и войдите снова.' };
  }

  async verifyEmail(token: string) {
    const record = await this.useToken(token, 'VERIFY_EMAIL');
    await this.prisma.user.update({ where: { id: record.userId }, data: { emailVerifiedAt: new Date() } });
    return { message: 'Email подтверждён. Теперь можно войти.' };
  }

  async requestReset(emailValue: string) {
    const email = normalizeEmail(emailValue);
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (user) {
      const token = await this.emailToken(user.id, 'RESET_PASSWORD');
      await this.mail.send(email, 'Восстановление пароля — Pharma Agent', `${process.env.APP_URL || 'http://localhost:3000'}/reset-password?token=${token}`);
    }
    return { message: 'Если аккаунт существует, письмо со ссылкой отправлено.' };
  }

  async resetPassword(token: string, password: string) {
    this.password(password);
    const record = await this.useToken(token, 'RESET_PASSWORD');
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: record.userId }, data: { passwordHash: await bcrypt.hash(password, 12) } }),
      this.prisma.session.deleteMany({ where: { userId: record.userId } }),
    ]);
    return { message: 'Пароль изменён. Войдите с новым паролем.' };
  }
}
