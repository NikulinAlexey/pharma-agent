import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { StorageService } from '../storage.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, canManage } from '../common/auth';
import { Facility, matchMapSales } from './matching';

type Manifest = { regions: { slug: string; name: string; shortName: string; enabled: boolean; salesSubjects: string[]; geocoderRegion: string; center: [number, number]; zoom: number; districts: string[]; files: { districts: string; objects: string; meta: string } }[] };

@Injectable()
export class MapService {
  constructor(private prisma: PrismaService, private storage: StorageService, private audit: AuditService) {}

  private manifestKey(companyId: string) { return `companies/${companyId}/map/manifest.json`; }
  private async manifest(companyId: string) { return this.storage.readJson<Manifest>(this.manifestKey(companyId)); }
  private async region(companyId: string, slug: string) {
    const manifest = await this.manifest(companyId);
    const region = manifest.regions.find((item) => item.slug === slug && item.enabled);
    if (!region) throw new NotFoundException('Регион не найден');
    return region;
  }

  async regions(user: AuthUser) {
    const manifest = await this.manifest(user.membership.companyId);
    return { regions: manifest.regions.filter((item) => item.enabled), outdated: true, notice: 'Справочник скопирован из предыдущей версии и требует актуализации.' };
  }

  async data(user: AuthUser, slug: string, period?: string) {
    const region = await this.region(user.membership.companyId, slug);
    const base = `companies/${user.membership.companyId}/map/${slug}`;
    const [districts, rawObjects, meta, manualLinks, sales] = await Promise.all([
      this.storage.readJson<unknown>(`${base}/districts.geojson`),
      this.storage.readJson<Partial<Facility>[]>(`${base}/objects.json`),
      this.storage.readJson<unknown>(`${base}/meta.json`),
      this.prisma.mapLink.findMany({ where: { companyId: user.membership.companyId } }),
      this.prisma.saleRecord.findMany({ where: { companyId: user.membership.companyId, subject: { in: region.salesSubjects }, ...(canManage(user) ? {} : { membershipId: user.membership.id }), ...(period && period !== 'all' ? { month: period } : {}) }, orderBy: { date: 'desc' } }),
    ]);
    const facilities: Facility[] = rawObjects.map((item, index) => {
      const id = item.id || `legacy-${slug}-${index}-${item.lon}-${item.lat}`;
      return { id, sourceId: item.sourceId || id, name: item.name || 'Без названия', legalName: item.legalName, type: item.type || 'pharmacy', district: item.district || 'Не указан', lon: Number(item.lon), lat: Number(item.lat), region: slug, address: item.address || 'Адрес будет добавлен после актуализации справочника', matchKeys: [] };
    });
    const inputRows = sales.map((row) => {
      const extra = (row.extra || {}) as Record<string, unknown>;
      return { id: String(row.id), month: row.month, agent: row.agent, subject: row.subject, channel: row.channel, product: row.product, network: row.network, participant: row.participant, quantity: row.quantity, amount: Number(row.salesAmount), address: String(extra['Адрес'] || ''), inn: String(extra['ИНН участника'] || ''), district: String(extra['МД: Район города'] || '') };
    });
    const matched = matchMapSales(inputRows, facilities, manualLinks, [region.name, region.geocoderRegion, ...region.salesSubjects]);
    for (const facility of facilities) facility.matchKeys = matched.records.filter((row) => row.objectId === facility.id).map((row) => row.matchKey!).filter(Boolean);
    return { region, districts, objects: facilities, meta, records: matched.records, report: { participants: matched.participants, summary: { records: matched.records.length, linkedRecords: matched.records.filter((row) => row.objectId).length, ambiguous: matched.participants.filter((item) => item.status === 'ambiguous').length, unmatched: matched.participants.filter((item) => item.status === 'unmatched').length } }, outdated: true };
  }

  async link(user: AuthUser, input: { matchKey: string; sourceId: string; comment?: string }) {
    if (!canManage(user)) throw new ForbiddenException('Ручная привязка доступна владельцу и администраторам');
    if (!input.matchKey || !input.sourceId) throw new BadRequestException('Укажите участника и объект');
    const manifest = await this.manifest(user.membership.companyId);
    let found = false;
    for (const region of manifest.regions.filter((item) => item.enabled)) {
      const objects = await this.storage.readJson<Partial<Facility>[]>(`companies/${user.membership.companyId}/map/${region.slug}/objects.json`);
      if (objects.some((item, index) => (item.sourceId || item.id || `legacy-${region.slug}-${index}-${item.lon}-${item.lat}`) === input.sourceId)) { found = true; break; }
    }
    if (!found) throw new BadRequestException('Объект отсутствует в справочнике компании');
    const link = await this.prisma.mapLink.upsert({ where: { companyId_matchKey: { companyId: user.membership.companyId, matchKey: input.matchKey } }, create: { companyId: user.membership.companyId, matchKey: input.matchKey, sourceId: input.sourceId, comment: input.comment || '', createdById: user.id }, update: { sourceId: input.sourceId, comment: input.comment || '', createdById: user.id, createdAt: new Date() } });
    await this.audit.write(user.membership.companyId, user.id, 'map.link_saved', 'map_link', link.id, { matchKey: input.matchKey, sourceId: input.sourceId });
    return link;
  }

  async unlink(user: AuthUser, matchKey: string) {
    if (!canManage(user)) throw new ForbiddenException('Недостаточно прав');
    await this.prisma.mapLink.deleteMany({ where: { companyId: user.membership.companyId, matchKey } });
    await this.audit.write(user.membership.companyId, user.id, 'map.link_deleted', 'map_link', matchKey);
    return { ok: true };
  }
}
