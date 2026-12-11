import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import PDFDocument from 'pdfkit';
import { PrismaService } from '../prisma.service';
import { StorageService } from '../storage.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, canManage } from '../common/auth';
import { serverResource } from '../common/resources';

export type AnalyticsQuery = { period?: string; region?: string; employeeId?: string; subject?: string; channel?: string; network?: string; product?: string };
type Sale = { id: bigint; date: Date; month: string; agent: string; subject: string; channel: string; network: string; participant: string; product: string; quantity: number; salesAmount: Prisma.Decimal; membershipId: string; extra: Prisma.JsonValue | null };
type RegionManifest = { regions: { slug: string; name: string; salesSubjects: string[] }[] };

const networkLabel = (row: Pick<Sale, 'network' | 'participant'>) => row.network === 'Others' ? row.participant : row.network;
const money = (value: number) => new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 }).format(value);
const previousMonth = (period: string) => { const [year, month] = period.split('-').map(Number); return new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7); };

@Injectable()
export class AnalyticsService {
  constructor(private prisma: PrismaService, private storage: StorageService, private audit: AuditService) {}

  private async rows(user: AuthUser, query: AnalyticsQuery, periodOverride?: string) {
    const period = periodOverride ?? query.period;
    const where: Prisma.SaleRecordWhereInput = { companyId: user.membership.companyId };
    if (!canManage(user)) where.membershipId = user.membership.id;
    else if (query.employeeId && query.employeeId !== 'all') where.membershipId = query.employeeId;
    if (period && period !== 'all') where.month = period;
    if (query.subject && query.subject !== 'all') where.subject = query.subject;
    if (query.channel && query.channel !== 'all') where.channel = query.channel;
    if (query.product && query.product !== 'all') where.product = query.product;
    if (query.network && query.network !== 'all') where.network = query.network;
    if (query.region && query.region !== 'all') {
      const manifest = await this.storage.readJson<RegionManifest>(`companies/${user.membership.companyId}/map/manifest.json`);
      const region = manifest.regions.find((item) => item.slug === query.region);
      if (region) where.subject = { in: region.salesSubjects };
    }
    return this.prisma.saleRecord.findMany({ where, orderBy: [{ date: 'desc' }, { id: 'desc' }] }) as unknown as Sale[];
  }

  private summarize(rows: Sale[]) {
    const sum = (key: 'quantity' | 'salesAmount') => rows.reduce((total, row) => total + (key === 'salesAmount' ? Number(row.salesAmount) : row[key]), 0);
    const group = (getter: (row: Sale) => string) => {
      const map = new Map<string, { name: string; amount: number; quantity: number; rows: number }>();
      for (const row of rows) {
        const name = getter(row) || 'Не указано';
        const item = map.get(name) || { name, amount: 0, quantity: 0, rows: 0 };
        item.amount += Number(row.salesAmount); item.quantity += row.quantity; item.rows += 1;
        map.set(name, item);
      }
      return [...map.values()].sort((a, b) => b.amount - a.amount);
    };
    const district = (row: Sale) => {
      const extra = (row.extra || {}) as Record<string, unknown>;
      const md = String(extra['МД: Район города'] || '').trim();
      if (md) return md;
      const address = String(extra['Адрес'] || '');
      return address.match(/(?:р-н|район)\s+([^,;]+)/i)?.[1]?.trim() || 'Не определён';
    };
    return {
      kpi: { amount: sum('salesAmount'), quantity: sum('quantity'), participants: new Set(rows.map((row) => row.participant)).size, rows: rows.length },
      charts: { products: group((row) => row.product), networks: group(networkLabel), subjects: group((row) => row.subject), districts: group(district), months: group((row) => row.month).sort((a, b) => a.name.localeCompare(b.name)) },
    };
  }

  async get(user: AuthUser, query: AnalyticsQuery) {
    const rows = await this.rows(user, query);
    const summary = this.summarize(rows);
    const optionsWhere = { companyId: user.membership.companyId, ...(!canManage(user) ? { membershipId: user.membership.id } : {}) };
    const [allRows, employees] = await Promise.all([
      this.prisma.saleRecord.findMany({ where: optionsWhere, select: { month: true, subject: true, channel: true, network: true, participant: true, product: true } }),
      canManage(user) ? this.prisma.membership.findMany({ where: { companyId: user.membership.companyId, status: { not: 'PENDING' } }, select: { id: true, fullName: true, role: true, status: true } }) : [],
    ]);
    let previous = null;
    if (query.period && query.period !== 'all' && /^\d{4}-\d{2}$/.test(query.period)) previous = this.summarize(await this.rows(user, query, previousMonth(query.period))).kpi;
    const employeeStats = canManage(user) ? await this.employeeStats(user, query) : [];
    return { ...summary, previous, employeeStats, recent: rows.slice(0, 100).map((row) => ({ ...row, id: String(row.id), salesAmount: Number(row.salesAmount), extra: undefined })), options: { months: [...new Set(allRows.map((row) => row.month))].sort().reverse(), subjects: this.unique(allRows.map((row) => row.subject)), channels: this.unique(allRows.map((row) => row.channel)), networks: this.unique(allRows.map(networkLabel)), products: this.unique(allRows.map((row) => row.product)), employees } };
  }

  private unique(values: string[]) { return [...new Set(values)].filter(Boolean).sort((a, b) => a.localeCompare(b, 'ru')); }

  private async employeeStats(user: AuthUser, query: AnalyticsQuery) {
    const currentRows = await this.rows(user, { ...query, employeeId: undefined });
    const previousRows = query.period && query.period !== 'all' ? await this.rows(user, { ...query, employeeId: undefined }, previousMonth(query.period)) : [];
    const members = await this.prisma.membership.findMany({ where: { companyId: user.membership.companyId, status: { not: 'PENDING' } }, select: { id: true, fullName: true, position: true, status: true } });
    const total = currentRows.reduce((sum, row) => sum + Number(row.salesAmount), 0);
    const previousByMember = new Map<string, number>();
    for (const row of previousRows) previousByMember.set(row.membershipId, (previousByMember.get(row.membershipId) || 0) + Number(row.salesAmount));
    return members.map((member) => {
      const rows = currentRows.filter((row) => row.membershipId === member.id);
      const amount = rows.reduce((sum, row) => sum + Number(row.salesAmount), 0);
      const previousAmount = previousByMember.get(member.id) || 0;
      return { ...member, amount, quantity: rows.reduce((sum, row) => sum + row.quantity, 0), participants: new Set(rows.map((row) => row.participant)).size, rows: rows.length, previousAmount, change: previousAmount ? (amount - previousAmount) / previousAmount * 100 : null, share: total ? amount / total * 100 : 0, trend: this.summarize(rows).charts.months };
    }).sort((a, b) => b.amount - a.amount).map((item, index) => ({ ...item, rank: index + 1 }));
  }

  async pdf(user: AuthUser, query: AnalyticsQuery) {
    if (!canManage(user)) query = { ...query, employeeId: user.membership.id };
    const data = await this.get(user, query);
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36, info: { Title: 'Pharma Agent — аналитика продаж' } });
    doc.registerFont('noto', serverResource('assets', 'NotoSans-Regular.ttf'));
    doc.font('noto').fillColor('#111827');
    doc.fontSize(22).text('Pharma Agent', { continued: false });
    doc.fontSize(10).fillColor('#6b7280').text(`${user.membership.company.name} · ${query.period === 'all' || !query.period ? 'Весь период' : query.period} · сформировано ${new Date().toLocaleDateString('ru-RU')}`);
    doc.moveDown(1.2).fillColor('#111827').fontSize(12).text('Ключевые показатели');
    const labels = [['Продажи', money(data.kpi.amount)], ['Упаковки', String(data.kpi.quantity)], ['Участники', String(data.kpi.participants)], ['Строки', String(data.kpi.rows)]];
    labels.forEach(([label, value], index) => { const x = 36 + index * 190; doc.rect(x, 112, 174, 58).fillAndStroke('#f8fafc', '#e5e7eb'); doc.fillColor('#6b7280').fontSize(9).text(label, x + 12, 124); doc.fillColor('#0064e6').fontSize(15).text(value, x + 12, 143, { width: 150, ellipsis: true }); });
    doc.fillColor('#111827').fontSize(12).text('Топ продуктов по сумме', 36, 198).text('Сотрудники', 430, 198);
    doc.fontSize(9);
    data.charts.products.slice(0, 8).forEach((item, index) => { const y = 222 + index * 27; doc.fillColor('#111827').text(`${index + 1}. ${item.name}`, 36, y, { width: 220, ellipsis: true }); doc.text(money(item.amount), 260, y, { width: 120, align: 'right' }); doc.text(`${item.quantity} шт.`, 260, y + 12, { width: 120, align: 'right' }).fillColor('#6b7280'); });
    if (canManage(user)) data.employeeStats.slice(0, 8).forEach((item, index) => { const y = 222 + index * 27; doc.fillColor('#111827').text(`${index + 1}. ${item.fullName}`, 430, y, { width: 190, ellipsis: true }); doc.text(money(item.amount), 625, y, { width: 120, align: 'right' }); doc.fillColor('#6b7280').text(`${item.share.toFixed(1)}% компании`, 625, y + 12, { width: 120, align: 'right' }); });
    else doc.fillColor('#6b7280').fontSize(10).text('Отчёт содержит только ваши продажи.', 430, 225);
    const activeFilters = [query.region, query.subject, query.channel, query.network, query.product].filter((value) => value && value !== 'all').join(' · ');
    doc.fillColor('#6b7280').fontSize(8).text(`Фильтры: ${activeFilters || 'все данные'}`, 36, 540);
    doc.text('Несвязанные с картой продажи включены в показатели.', 430, 540);
    doc.end();
    await this.audit.write(user.membership.companyId, user.id, 'analytics.report_downloaded', 'company', user.membership.companyId, { query });
    return doc;
  }
}
