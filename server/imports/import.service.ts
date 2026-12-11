import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { PrismaService } from '../prisma.service';
import { StorageService } from '../storage.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, canManage } from '../common/auth';
import { FileAnalysis, parseImportFile, ParsedSale } from './import-parser';

export type ConfirmDecision = { fileId: string; monthConfirmed: boolean; agentConfirmed?: boolean; multiMonth?: 'import_all' | 'replace_file'; repeatAction?: 'append' | 'replace'; includeDuplicates?: boolean };

@Injectable()
export class ImportService {
  constructor(private prisma: PrismaService, private storage: StorageService, private audit: AuditService) {}

  private async ownerFor(user: AuthUser, ownerMembershipId?: string) {
    if (!canManage(user) || !ownerMembershipId || ownerMembershipId === user.membership.id) return user.membership;
    const owner = await this.prisma.membership.findFirst({ where: { id: ownerMembershipId, companyId: user.membership.companyId, status: 'ACTIVE' } });
    if (!owner) throw new BadRequestException('Сотрудник не найден в вашей компании');
    return owner;
  }

  async upload(user: AuthUser, files: Express.Multer.File[], ownerMembershipId?: string) {
    if (!files.length) throw new BadRequestException('Выберите хотя бы один файл');
    if (files.length > 10) throw new BadRequestException('Можно загрузить не более 10 файлов за раз');
    const owner = await this.ownerFor(user, ownerMembershipId);
    const batch = await this.prisma.importBatch.create({ data: { companyId: user.membership.companyId, uploaderUserId: user.id } });
    for (const file of files) {
      const id = randomUUID();
      const extension = path.extname(file.originalname).toLowerCase();
      const storageKey = `companies/${user.membership.companyId}/imports/${id}/original${extension}`;
      const analysisKey = `companies/${user.membership.companyId}/imports/${id}/rows.json`;
      try {
        if (!['.xlsx', '.xls', '.csv'].includes(extension)) throw new BadRequestException('Поддерживаются только .xlsx, .xls и .csv');
        if (file.size > 20 * 1024 * 1024) throw new BadRequestException('Размер файла превышает 20 МБ');
        const buffer = await readFile(file.path);
        const sha256 = createHash('sha256').update(buffer).digest('hex');
        await this.storage.save(storageKey, file.path);
        const parsed = parseImportFile(buffer, file.originalname);
        const months = parsed.analysis.months.map((item) => item.month);
        const [existingMonths, sameFile, existingRows] = await Promise.all([
          months.length ? this.prisma.saleRecord.groupBy({ by: ['month'], where: { companyId: user.membership.companyId, membershipId: owner.id, month: { in: months } } }) : [],
          this.prisma.importFile.findFirst({ where: { companyId: user.membership.companyId, ownerMembershipId: owner.id, sha256, status: 'CONFIRMED' }, select: { id: true } }),
          months.length ? this.prisma.saleRecord.findMany({ where: { companyId: user.membership.companyId, membershipId: owner.id, month: { in: months } }, select: { rowHash: true } }) : [],
        ]);
        const existingHashes = new Set(existingRows.map((item) => item.rowHash));
        parsed.analysis.existingMonths = existingMonths.map((item) => item.month);
        parsed.analysis.sameFileId = sameFile?.id;
        parsed.analysis.existingDuplicates = parsed.rows.filter((row) => existingHashes.has(row.rowHash)).length;
        await this.storage.saveJson(analysisKey, parsed.rows);
        await this.prisma.importFile.create({ data: { id, batchId: batch.id, companyId: user.membership.companyId, uploaderUserId: user.id, ownerMembershipId: owner.id, originalName: file.originalname, storageKey, analysisKey, sha256, size: file.size, mime: file.mimetype || 'application/octet-stream', status: parsed.analysis.errors.length ? 'FAILED' : 'ANALYZED', analysis: parsed.analysis as unknown as Prisma.InputJsonValue } });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Не удалось прочитать файл';
        const analysis: FileAnalysis = { sheet: 'Data', rows: 0, agent: '', agents: [], months: [], errors: [{ row: 1, field: 'Файл', message }], duplicates: [], totalQuantity: 0, totalAmount: 0 };
        await this.storage.saveJson(analysisKey, []);
        await this.prisma.importFile.create({ data: { id, batchId: batch.id, companyId: user.membership.companyId, uploaderUserId: user.id, ownerMembershipId: owner.id, originalName: file.originalname, storageKey, analysisKey, sha256: '', size: file.size, mime: file.mimetype || '', status: 'FAILED', analysis: analysis as unknown as Prisma.InputJsonValue } });
      } finally {
        await rm(file.path, { force: true });
      }
    }
    await this.audit.write(user.membership.companyId, user.id, 'import.uploaded', 'import_batch', batch.id, { files: files.length, ownerMembershipId: owner.id });
    return this.getBatch(user, batch.id);
  }

  async getBatch(user: AuthUser, batchId: string) {
    const batch = await this.prisma.importBatch.findFirst({ where: { id: batchId, companyId: user.membership.companyId }, include: { files: { include: { ownerMembership: { select: { id: true, fullName: true } } }, orderBy: { createdAt: 'asc' } } } });
    if (!batch) throw new NotFoundException('Загрузка не найдена');
    if (!canManage(user) && batch.uploaderUserId !== user.id) throw new ForbiddenException('Недостаточно прав');
    return { ...batch, files: await this.withAuthors(batch.files) };
  }

  private async withAuthors<T extends { uploaderUserId: string; companyId: string }>(files: T[]) {
    if (!files.length) return files;
    const members = await this.prisma.membership.findMany({ where: { companyId: files[0].companyId }, select: { userId: true, fullName: true } });
    const names = new Map(members.map((member) => [member.userId, member.fullName]));
    return files.map((file) => ({ ...file, uploaderName: names.get(file.uploaderUserId) || 'Удалённый пользователь' }));
  }

  async confirm(user: AuthUser, batchId: string, decisions: ConfirmDecision[]) {
    const batch = await this.getBatch(user, batchId);
    if (batch.status === 'CONFIRMED') throw new BadRequestException('Эта загрузка уже подтверждена');
    const pending = batch.files.filter((file) => file.status === 'ANALYZED');
    if (!pending.length) throw new BadRequestException('Нет файлов, готовых к подтверждению');
    for (const file of pending) {
      const decision = decisions.find((item) => item.fileId === file.id);
      if (!decision?.monthConfirmed) throw new BadRequestException(`Подтвердите месяц и владельца данных для файла ${file.originalName}`);
      const analysis = file.analysis as unknown as FileAnalysis;
      if (analysis.agent !== file.ownerMembership.fullName && !decision.agentConfirmed) throw new BadRequestException(`Подтвердите несовпадение ФИО для файла ${file.originalName}`);
      if (analysis.months.length > 1 && !decision.multiMonth) throw new BadRequestException(`Выберите действие с месяцами для файла ${file.originalName}`);
      if (analysis.existingMonths?.length && !decision.repeatAction) throw new BadRequestException(`Выберите добавление или замену для ${file.originalName}`);
    }
    const results: { fileId: string; status: string; inserted?: number; skipped?: number }[] = [];
    for (const file of batch.files) {
      if (file.status === 'FAILED' || file.status === 'CONFIRMED') continue;
      const decision = decisions.find((item) => item.fileId === file.id);
      if (!decision) throw new BadRequestException(`Подтвердите месяц и действие для файла ${file.originalName}`);
      const analysis = file.analysis as unknown as FileAnalysis;
      if (analysis.months.length > 1 && decision.multiMonth !== 'import_all') {
        await this.prisma.importFile.update({ where: { id: file.id }, data: { status: 'CANCELLED' } });
        results.push({ fileId: file.id, status: 'cancelled' });
        continue;
      }
      if (analysis.existingMonths?.length && !decision.repeatAction) throw new BadRequestException(`Выберите добавление или замену для ${file.originalName}`);
      const rows = await this.storage.readJson<ParsedSale[]>(file.analysisKey);
      const seen = new Set<string>();
      let existingHashes = new Set<string>();
      if (decision.repeatAction !== 'replace') {
        const existing = await this.prisma.saleRecord.findMany({ where: { companyId: file.companyId, membershipId: file.ownerMembershipId, month: { in: analysis.months.map((item) => item.month) } }, select: { rowHash: true } });
        existingHashes = new Set(existing.map((item) => item.rowHash));
      }
      const selected = rows.filter((row) => {
        if (!decision.includeDuplicates && seen.has(row.rowHash)) return false;
        seen.add(row.rowHash);
        if (!decision.includeDuplicates && existingHashes.has(row.rowHash)) return false;
        return true;
      });
      const inserted = await this.prisma.$transaction(async (tx) => {
        if (decision.repeatAction === 'replace') {
          await tx.saleRecord.deleteMany({ where: { companyId: file.companyId, membershipId: file.ownerMembershipId, month: { in: analysis.months.map((item) => item.month) } } });
        }
        for (let index = 0; index < selected.length; index += 5000) {
          await tx.saleRecord.createMany({ data: selected.slice(index, index + 5000).map((row) => ({ companyId: file.companyId, membershipId: file.ownerMembershipId, importFileId: file.id, date: new Date(`${row.date}T00:00:00.000Z`), month: row.month, agent: row.agent, subject: row.subject, channel: row.channel, network: row.network, participant: row.participant, product: row.product, quantity: row.quantity, salesAmount: row.salesAmount, rowNumber: row.rowNumber, rowHash: row.rowHash, extra: row.extra as Prisma.InputJsonValue })) });
        }
        await tx.importFile.update({ where: { id: file.id }, data: { status: 'CONFIRMED', confirmedAt: new Date(), analysis: { ...analysis, confirmedMonths: analysis.months.map((item) => item.month), insertedRows: selected.length, skippedDuplicates: rows.length - selected.length, repeatAction: decision.repeatAction || 'append' } as unknown as Prisma.InputJsonValue } });
        return selected.length;
      });
      await this.audit.write(file.companyId, user.id, decision.repeatAction === 'replace' ? 'import.replaced' : 'import.appended', 'import_file', file.id, { inserted, skippedDuplicates: rows.length - selected.length, months: analysis.months.map((item) => item.month) });
      results.push({ fileId: file.id, status: 'confirmed', inserted, skipped: rows.length - selected.length });
    }
    await this.prisma.importBatch.update({ where: { id: batchId }, data: { status: 'CONFIRMED', confirmedAt: new Date() } });
    return { results };
  }

  async cancel(user: AuthUser, batchId: string) {
    const batch = await this.getBatch(user, batchId);
    if (batch.status === 'CONFIRMED') throw new BadRequestException('Подтверждённую загрузку нельзя отменить');
    await this.prisma.importBatch.update({ where: { id: batchId }, data: { status: 'CANCELLED' } });
    await this.prisma.importFile.updateMany({ where: { batchId, status: 'ANALYZED' }, data: { status: 'CANCELLED' } });
    return { ok: true };
  }

  async history(user: AuthUser) {
    const where = canManage(user) ? { companyId: user.membership.companyId } : { companyId: user.membership.companyId, ownerMembershipId: user.membership.id };
    const files = await this.prisma.importFile.findMany({ where, include: { ownerMembership: { select: { fullName: true } } }, orderBy: { createdAt: 'desc' }, take: 200 });
    return this.withAuthors(files);
  }

  async download(user: AuthUser, fileId: string) {
    const file = await this.prisma.importFile.findFirst({ where: { id: fileId, companyId: user.membership.companyId } });
    if (!file) throw new NotFoundException('Файл не найден');
    if (!canManage(user) && file.ownerMembershipId !== user.membership.id) throw new ForbiddenException('Можно скачивать только собственные файлы');
    await this.audit.write(file.companyId, user.id, 'import.downloaded', 'import_file', file.id);
    return file;
  }

  fileStream(storageKey: string) {
    return this.storage.stream(storageKey);
  }
}
