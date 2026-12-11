import { describe, expect, it } from 'vitest';
import { facilityMatchKey, matchMapSales, normalizeAddress, normalizeLegalName } from '../server/map/matching';
import type { Facility, MapSale } from '../server/map/matching';

type InputSale = Omit<MapSale, 'objectId' | 'matchKey'>;
const facility = (id: string, legalName = 'ООО «Апрель»'): Facility => ({ id, sourceId: `source-${id}`, name: `Аптека ${id}`, legalName, type: 'pharmacy', district: 'Центральный', lon: 30.3, lat: 59.9, region: 'spb', address: 'Санкт-Петербург, улица Ленина, дом 5' });
const sale = (participant = 'ООО «Апрель»'): InputSale => ({ id: crypto.randomUUID(), month: '2026-10', agent: 'Иванов Иван', subject: 'Санкт-Петербург', channel: 'Аптека', product: 'Витамин D3', network: participant, participant, quantity: 2, amount: 1000, address: 'г. Санкт-Петербург, ул. Ленина, д. 5', inn: '7800000000', district: 'Центральный район' });

describe('map matching', () => {
  it('normalizes organization names and addresses deterministically', () => {
    expect(normalizeLegalName('ООО «Аптека Ёлка»')).toBe(normalizeLegalName('аптека елка'));
    expect(normalizeAddress('улица Ленина, дом 5')).toBe(normalizeAddress('ул. Ленина, д. 5'));
    expect(facilityMatchKey('ул. Ленина, дом 5', '7800000000', 'Апрель')).toBe(facilityMatchKey('улица Ленина, дом 5', '7800000000', 'Другое'));
  });

  it('automatically links only a unique address match', () => {
    const result = matchMapSales([sale()], [facility('one')], [], ['Санкт-Петербург']);
    expect(result.records[0].objectId).toBe('one');
    expect(result.participants[0].status).toBe('auto');
  });

  it('keeps sales unmatched without a candidate and supports explicit manual links', () => {
    const unmatchedSale = { ...sale(), address: 'проспект Мира, 10' };
    const unmatched = matchMapSales([unmatchedSale], [facility('one')], [], ['Санкт-Петербург']);
    expect(unmatched.records[0].objectId).toBeNull();
    expect(unmatched.participants).toHaveLength(1);
    expect(unmatched.participants[0].status).toBe('unmatched');

    const key = facilityMatchKey(unmatchedSale.address, unmatchedSale.inn, unmatchedSale.participant)!;
    const manuallyLinked = matchMapSales([unmatchedSale], [facility('one')], [{ matchKey: key, sourceId: 'source-one' }], ['Санкт-Петербург']);
    expect(manuallyLinked.records[0].objectId).toBe('one');
    expect(manuallyLinked.participants[0].status).toBe('manual');
  });

  it('disambiguates multiple addresses by legal name', () => {
    const result = matchMapSales([sale()], [facility('one', 'ООО «Апрель»'), facility('two', 'ООО «Другое»')], [], ['Санкт-Петербург']);
    expect(result.records[0].objectId).toBe('one');
    expect(result.participants[0].matchedBy).toBe('address_name');
  });
});
