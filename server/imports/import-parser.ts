import { createHash } from 'node:crypto';
import * as XLSX from 'xlsx';

export const REQUIRED_COLUMNS = ['Дата', 'Агент', 'Субъект РФ', 'Канал продаж', 'Сеть', 'Наименование участника', 'БАД_Имя', 'Итог КОЛИЧЕСТВО, шт', 'Итог СУММА ПРОДАЖ, руб.'] as const;

export type ImportError = { row: number; field: string; message: string; value?: string };
export type ParsedSale = {
  date: string;
  month: string;
  agent: string;
  subject: string;
  channel: string;
  network: string;
  participant: string;
  product: string;
  quantity: number;
  salesAmount: number;
  rowNumber: number;
  rowHash: string;
  extra: Record<string, unknown>;
};
export type DuplicateInfo = { rowHash: string; rows: number[]; date: string; participant: string; quantity: number; salesAmount: number };
export type FileAnalysis = {
  sheet: string;
  rows: number;
  agent: string;
  agents: string[];
  months: { month: string; rows: number }[];
  errors: ImportError[];
  duplicates: DuplicateInfo[];
  existingMonths?: string[];
  sameFileId?: string;
  existingDuplicates?: number;
  totalQuantity: number;
  totalAmount: number;
};

const text = (value: unknown) => String(value ?? '').trim();
const canonical = (value: unknown): unknown => {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]));
  return value;
};
const rowHash = (value: unknown) => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');

function parseDate(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return new Date(Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()));
  if (typeof value === 'number') {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed) return new Date(Date.UTC(parsed.y, parsed.m - 1, parsed.d));
  }
  const source = text(value);
  let match = source.match(/^(\d{1,2})[.](\d{1,2})[.](\d{4})(?:\s|$)/);
  if (match) return validDate(Number(match[3]), Number(match[2]), Number(match[1]));
  match = source.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]|$)/);
  if (match) return validDate(Number(match[1]), Number(match[2]), Number(match[3]));
  return null;
}

function validDate(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null;
}

function numberValue(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const normalized = text(value).replace(/[\s\u00a0]/g, '').replace(',', '.').replace('₽', '');
  if (!normalized) return null;
  const result = Number(normalized);
  return Number.isFinite(result) ? result : null;
}

export function parseImportFile(buffer: Buffer, filename: string): { analysis: FileAnalysis; rows: ParsedSale[] } {
  const extension = filename.toLowerCase().split('.').pop();
  const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true, raw: true });
  const isCsv = extension === 'csv';
  const sheet = isCsv ? workbook.SheetNames[0] : 'Data';
  const errors: ImportError[] = [];
  if (!sheet || !workbook.Sheets[sheet]) {
    errors.push({ row: 1, field: 'Лист', message: isCsv ? 'CSV-файл пуст' : 'Не найден лист Data. Лист СВОД не используется.' });
    return emptyAnalysis(sheet || 'Data', errors);
  }
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[sheet], { header: 1, defval: null, raw: true });
  if (matrix.length > 50001) errors.push({ row: 50002, field: 'Файл', message: 'Превышен лимит 50 000 строк данных' });
  const headers = (matrix[0] || []).map(text);
  const indexes = new Map(headers.map((header, index) => [header, index]));
  for (const required of REQUIRED_COLUMNS) {
    if (!indexes.has(required)) errors.push({ row: 1, field: required, message: `Добавьте обязательный столбец «${required}»` });
  }
  if (errors.some((error) => error.row === 1)) return emptyAnalysis(sheet, errors);
  const rows: ParsedSale[] = [];
  const agents = new Set<string>();
  const byMonth = new Map<string, number>();
  let totalQuantity = 0;
  let totalAmount = 0;
  for (let index = 1; index < Math.min(matrix.length, 50001); index += 1) {
    const raw = matrix[index] || [];
    const rowNumber = index + 1;
    if (raw.every((value) => text(value) === '')) continue;
    const record = Object.fromEntries(headers.map((header, column) => [header, raw[column]]));
    const date = parseDate(record['Дата']);
    const requiredTextFields = REQUIRED_COLUMNS.filter((column) => !['Дата', 'Итог КОЛИЧЕСТВО, шт', 'Итог СУММА ПРОДАЖ, руб.'].includes(column));
    for (const field of requiredTextFields) {
      if (!text(record[field])) errors.push({ row: rowNumber, field, message: `Заполните поле «${field}»`, value: text(record[field]) });
    }
    if (!date) errors.push({ row: rowNumber, field: 'Дата', message: 'Укажите корректную дату, например 15.10.2026', value: text(record['Дата']) });
    const quantity = numberValue(record['Итог КОЛИЧЕСТВО, шт']);
    const salesAmount = numberValue(record['Итог СУММА ПРОДАЖ, руб.']);
    if (quantity === null) errors.push({ row: rowNumber, field: 'Итог КОЛИЧЕСТВО, шт', message: 'Укажите число без текста', value: text(record['Итог КОЛИЧЕСТВО, шт']) });
    if (salesAmount === null) errors.push({ row: rowNumber, field: 'Итог СУММА ПРОДАЖ, руб.', message: 'Укажите сумму числом, например 1250.50', value: text(record['Итог СУММА ПРОДАЖ, руб.']) });
    if (!date || quantity === null || salesAmount === null || requiredTextFields.some((field) => !text(record[field]))) continue;
    const agent = text(record['Агент']);
    agents.add(agent);
    const isoDate = date.toISOString().slice(0, 10);
    const month = isoDate.slice(0, 7);
    byMonth.set(month, (byMonth.get(month) || 0) + 1);
    totalQuantity += quantity;
    totalAmount += salesAmount;
    const extra = Object.fromEntries(Object.entries(record).filter(([key]) => !REQUIRED_COLUMNS.includes(key as typeof REQUIRED_COLUMNS[number])));
    rows.push({ date: isoDate, month, agent, subject: text(record['Субъект РФ']), channel: text(record['Канал продаж']), network: text(record['Сеть']), participant: text(record['Наименование участника']), product: text(record['БАД_Имя']), quantity, salesAmount, rowNumber, rowHash: rowHash(record), extra });
  }
  if (agents.size > 1) errors.push({ row: 2, field: 'Агент', message: `В одном файле допустим один агент. Найдены: ${[...agents].join(', ')}` });
  const duplicateMap = new Map<string, ParsedSale[]>();
  for (const row of rows) duplicateMap.set(row.rowHash, [...(duplicateMap.get(row.rowHash) || []), row]);
  const duplicates = [...duplicateMap.values()].filter((items) => items.length > 1).map((items) => ({ rowHash: items[0].rowHash, rows: items.map((item) => item.rowNumber), date: items[0].date, participant: items[0].participant, quantity: items[0].quantity, salesAmount: items[0].salesAmount }));
  return {
    rows,
    analysis: { sheet, rows: rows.length, agent: [...agents][0] || '', agents: [...agents], months: [...byMonth].map(([month, count]) => ({ month, rows: count })), errors, duplicates, totalQuantity, totalAmount },
  };
}

function emptyAnalysis(sheet: string, errors: ImportError[]) {
  return { analysis: { sheet, rows: 0, agent: '', agents: [], months: [], errors, duplicates: [], totalQuantity: 0, totalAmount: 0 } as FileAnalysis, rows: [] as ParsedSale[] };
}
