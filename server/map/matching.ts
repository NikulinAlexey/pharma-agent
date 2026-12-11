import { createHash } from 'node:crypto';

export type Facility = { id: string; sourceId?: string; name: string; legalName?: string; type: 'pharmacy' | 'clinic'; district: string; lon: number; lat: number; region: string; address?: string; matchKeys?: string[] };
export type MapSale = { id: string; month: string; agent: string; subject: string; channel: string; product: string; network: string; participant: string; quantity: number; amount: number; address: string; inn: string; district: string; objectId: string | null; matchKey: string | null };

export const norm = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim();
export const normalizeLegalName = (value: unknown) => norm(value).toLowerCase().replaceAll('ё', 'е').replace(/(?<![a-zа-я0-9])(?:ооо|ао|пао|зао|ип)(?![a-zа-я0-9])/gu, '').replace(/[^a-zа-я0-9]+/gu, ' ').trim();
export const normalizeAddress = (value: unknown) => norm(value).toLowerCase().replaceAll('ё', 'е').replace(/(?<![a-zа-я0-9])(?:проспект|пр-кт)(?![a-zа-я0-9])/gu, 'пр').replace(/(?<![a-zа-я0-9])улица(?![a-zа-я0-9])/gu, 'ул').replace(/(?<![a-zа-я0-9])переулок(?![a-zа-я0-9])/gu, 'пер').replace(/(?<![a-zа-я0-9])набережная(?![a-zа-я0-9])/gu, 'наб').replace(/(?<![a-zа-я0-9])корпус(?![a-zа-я0-9])/gu, 'к').replace(/(?<![a-zа-я0-9])строение(?![a-zа-я0-9])/gu, 'стр').replace(/(?<![a-zа-я0-9])литера(?![a-zа-я0-9])/gu, 'лит').replace(/(?<![a-zа-я0-9])дом(?![a-zа-я0-9])/gu, 'д').replace(/[^a-zа-я0-9]+/gu, ' ').trim();
export const normalizeDistrict = (value: unknown) => norm(value).toLowerCase().replaceAll('ё', 'е').replace(/^р\s*н\s+/u, '').replace(/\s+(?:район|р-н)$/u, '').trim();

export function addressForMatch(value: unknown, district: string, regionNames: string[]) {
  let address = normalizeAddress(value).replace(/(?<![a-zа-я0-9])д (?=\d)/gu, '').replace(/^(?:россия |рф |г )/u, '');
  for (const name of regionNames) {
    const region = normalizeAddress(name);
    if (region && address.startsWith(`${region} `)) address = address.slice(region.length + 1);
  }
  const normalizedDistrict = normalizeDistrict(district);
  if (normalizedDistrict) address = address.replace(new RegExp(`^(?:г )?${normalizedDistrict}(?: район)? `, 'u'), '');
  return address;
}

export function facilityMatchKey(address: unknown, inn: unknown, legalName: unknown) {
  const normalizedAddress = normalizeAddress(address);
  const normalizedInn = norm(inn).replace(/\D/gu, '');
  const name = normalizeLegalName(legalName);
  if (!normalizedAddress || (!normalizedInn && !name)) return null;
  return createHash('sha256').update(`${normalizedAddress}|${normalizedInn ? `inn:${normalizedInn}` : `name:${name}`}`).digest('hex').slice(0, 24);
}

export function matchMapSales(inputRows: Omit<MapSale, 'objectId' | 'matchKey'>[], facilities: Facility[], manualLinks: { matchKey: string; sourceId: string }[], regionNames: string[]) {
  const pharmacies = facilities.filter((item) => item.type === 'pharmacy');
  const manual = new Map(manualLinks.map((link) => [link.matchKey, link.sourceId]));
  const byId = new Map(facilities.flatMap((item) => [[item.id, item], ...(item.sourceId ? [[item.sourceId, item] as [string, Facility]] : [])] as [string, Facility][]));
  const grouped = new Map<string, Omit<MapSale, 'objectId' | 'matchKey'>[]>();
  for (const row of inputRows) {
    const key = facilityMatchKey(row.address, row.inn, row.participant);
    if (key) grouped.set(key, [...(grouped.get(key) || []), row]);
  }
  const linkByKey = new Map<string, { facility: Facility | null; status: 'manual' | 'auto' | 'ambiguous' | 'unmatched'; matchedBy: string | null; candidates: Facility[] }>();
  for (const [key, rows] of grouped) {
    const manualTarget = manual.get(key);
    if (manualTarget) {
      linkByKey.set(key, { facility: byId.get(manualTarget) || null, status: 'manual', matchedBy: 'manual', candidates: [] });
      continue;
    }
    const sample = rows[0];
    const candidates = pharmacies.filter((facility) => facility.address && normalizeDistrict(facility.district) === normalizeDistrict(sample.district) && addressForMatch(facility.address, facility.district, regionNames) === addressForMatch(sample.address, sample.district, regionNames));
    let selected = candidates.length === 1 ? candidates[0] : null;
    let matchedBy = selected ? 'address' : null;
    if (candidates.length > 1) {
      const names = new Set(rows.flatMap((row) => [normalizeLegalName(row.participant), normalizeLegalName(row.network)]).filter(Boolean));
      const named = candidates.filter((facility) => names.has(normalizeLegalName(facility.legalName || facility.name)));
      if (named.length === 1) { selected = named[0]; matchedBy = 'address_name'; }
    }
    linkByKey.set(key, { facility: selected, status: selected ? 'auto' : candidates.length ? 'ambiguous' : 'unmatched', matchedBy, candidates });
  }
  const records: MapSale[] = inputRows.map((row) => {
    const key = facilityMatchKey(row.address, row.inn, row.participant);
    const link = key ? linkByKey.get(key) : null;
    return { ...row, matchKey: key, objectId: link?.facility?.id || null };
  });
  const participants = [...grouped].map(([matchKey, rows]) => {
    const link = linkByKey.get(matchKey)!;
    return { matchKey, name: rows[0].participant, address: rows[0].address, district: rows[0].district, rows: rows.length, packs: rows.reduce((sum, row) => sum + row.quantity, 0), amount: rows.reduce((sum, row) => sum + row.amount, 0), status: link.status, matchedBy: link.matchedBy, facility: link.facility ? { id: link.facility.id, name: link.facility.name, address: link.facility.address || '' } : null, candidates: link.candidates.map((item) => ({ id: item.id, sourceId: item.sourceId || item.id, name: item.name, address: item.address || '' })) };
  });
  return { records, participants };
}
