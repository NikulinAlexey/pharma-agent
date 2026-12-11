import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { parseImportFile, REQUIRED_COLUMNS } from '../server/imports/import-parser';

const validRow = () => ['15.10.2026', 'Иванов Иван', 'Санкт-Петербург', 'Аптека', 'Апрель', 'ООО «Тест»', 'Витамин D3', '2', '1 250,50'];
function workbook(rows: unknown[][], columns: string[] = [...REQUIRED_COLUMNS]) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([columns, ...rows]), 'Data');
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Дата'], ['01.01.2035']]), 'СВОД');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

describe('parseImportFile', () => {
  it('reads only Data, normalizes numbers and detects exact duplicates', () => {
    const result = parseImportFile(workbook([validRow(), validRow(), ['16.10.2026', 'Иванов Иван', 'Санкт-Петербург', 'Аптека', 'Others', 'ИП Соколова', 'Магний B6', 3, 900]]), 'sales.xlsx');
    expect(result.analysis.errors).toEqual([]);
    expect(result.analysis.rows).toBe(3);
    expect(result.analysis.sheet).toBe('Data');
    expect(result.analysis.months).toEqual([{ month: '2026-10', rows: 3 }]);
    expect(result.analysis.totalAmount).toBe(3401);
    expect(result.analysis.totalQuantity).toBe(7);
    expect(result.analysis.duplicates).toHaveLength(1);
    expect(result.analysis.duplicates[0].rows).toEqual([2, 3]);
    expect(result.rows[0].date).toBe('2026-10-15');
  });

  it('blocks a file with row-level field, date and number errors', () => {
    const broken = validRow(); broken[0] = '31.02.2026'; broken[2] = ''; broken[7] = 'две'; broken[8] = 'нет суммы';
    const result = parseImportFile(workbook([broken]), 'broken.xlsx');
    expect(result.rows).toHaveLength(0);
    expect(result.analysis.errors.map((error) => error.field)).toEqual(expect.arrayContaining(['Дата', 'Субъект РФ', 'Итог КОЛИЧЕСТВО, шт', 'Итог СУММА ПРОДАЖ, руб.']));
    expect(result.analysis.errors.every((error) => error.row === 2)).toBe(true);
  });

  it('requires all mandatory columns and ignores unrelated sheets', () => {
    const columns = [...REQUIRED_COLUMNS].filter((column) => column !== 'Канал продаж');
    const result = parseImportFile(workbook([validRow().filter((_, index) => index !== 3)], columns), 'missing.xlsx');
    expect(result.analysis.errors).toContainEqual(expect.objectContaining({ row: 1, field: 'Канал продаж' }));
  });

  it('rejects multiple agents and reports all detected months', () => {
    const second = validRow(); second[0] = '02.11.2026'; second[1] = 'Петров Пётр';
    const result = parseImportFile(workbook([validRow(), second]), 'agents.xlsx');
    expect(result.analysis.months.map((item) => item.month)).toEqual(['2026-10', '2026-11']);
    expect(result.analysis.errors).toContainEqual(expect.objectContaining({ field: 'Агент' }));
  });

  it('parses CSV and Excel serial dates', () => {
    const csv = `\ufeff${REQUIRED_COLUMNS.join(';')}\n01.10.2026;Иванов Иван;Санкт-Петербург;Аптека;Апрель;ООО «Тест»;Витамин D3;1;100`;
    const csvResult = parseImportFile(Buffer.from(csv), 'sales.csv');
    expect(csvResult.analysis.errors).toEqual([]);
    expect(csvResult.rows[0].salesAmount).toBe(100);

    const serial = validRow(); serial[0] = 45992;
    const excelResult = parseImportFile(workbook([serial]), 'serial.xlsx');
    expect(excelResult.rows[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
