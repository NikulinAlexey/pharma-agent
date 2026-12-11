import { PrismaClient, Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import * as XLSX from 'xlsx';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const prisma = new PrismaClient();
const passwordHash = bcrypt.hashSync('Demo123!', 12);
const products = ['КардиоВит', 'Иммуно Форте', 'Омега-3 Актив', 'Магний B6', 'Витамин D3', 'Лакто Баланс'];
const networks = ['Ригла', 'Апрель', 'Первая помощь', 'Фармакор', 'Others'];
const months = ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'];
const districts = ['Адмиралтейский', 'Выборгский', 'Приморский', 'Московский', 'Невский', 'Центральный'];
const participants = ['ООО «Северная аптека»', 'ООО «Здоровый город»', 'ИП Соколова', 'ООО «Невская аптека»', 'ООО «Фарм-Плюс»'];
let randomState = 42;
const random = () => { randomState = (randomState * 1664525 + 1013904223) >>> 0; return randomState / 4294967296; };
const pick = <T>(items: T[]) => items[Math.floor(random() * items.length)];

async function main() {
  if (await prisma.user.findUnique({ where: { email: 'owner@pharma.demo' } })) {
    console.log('Демо-данные уже созданы.');
    return;
  }
  const company = await prisma.company.create({ data: { name: 'ООО «Северная звезда» (демо)', inn: '7800000000' } });
  const mapTarget = path.resolve(process.env.STORAGE_DIR || './storage', 'companies', company.id, 'map');
  await mkdir(path.dirname(mapTarget), { recursive: true });
  const { cp } = await import('node:fs/promises');
  await cp(path.resolve(process.cwd(), 'server/templates/regions'), mapTarget, { recursive: true });
  const people = [
    { email: 'owner@pharma.demo', fullName: 'Александр Северов', role: 'OWNER' as const, position: 'Генеральный директор' },
    { email: 'admin@pharma.demo', fullName: 'Мария Лебедева', role: 'ADMIN' as const, position: 'Руководитель отдела продаж' },
    { email: 'employee@pharma.demo', fullName: 'Иван Морозов', role: 'EMPLOYEE' as const, position: 'Фармацевтический представитель' },
    { email: 'employee2@pharma.demo', fullName: 'Елена Волкова', role: 'EMPLOYEE' as const, position: 'Фармацевтический представитель' },
  ];
  const memberships = [];
  for (const person of people) {
    const user = await prisma.user.create({ data: { email: person.email, passwordHash, emailVerifiedAt: new Date() } });
    memberships.push(await prisma.membership.create({ data: { userId: user.id, companyId: company.id, role: person.role, status: 'ACTIVE', fullName: person.fullName, position: person.position, phone: '+7 900 000-00-00', city: 'Санкт-Петербург', regionWork: 'Санкт-Петербург и Ленинградская область' } }));
  }
  await prisma.inviteLink.create({ data: { companyId: company.id, token: 'demo-invite-not-for-registration', createdById: memberships[0].userId } });
  await prisma.notification.create({ data: { userId: memberships[0].userId, title: 'Демо-компания готова', body: 'Синтетические продажи загружены за шесть месяцев.' } });
  const employees = memberships.slice(2);
  for (let employeeIndex = 0; employeeIndex < employees.length; employeeIndex += 1) {
    const employee = employees[employeeIndex];
    for (let monthIndex = 0; monthIndex < months.length; monthIndex += 1) {
      const month = months[monthIndex];
      const batch = await prisma.importBatch.create({ data: { companyId: company.id, uploaderUserId: memberships[1].userId, status: 'CONFIRMED', confirmedAt: new Date(`${month}-28T12:00:00Z`) } });
      const fileId = randomUUID();
      const originalName = `${employee.fullName} ${month}.xlsx`;
      const storageKey = `companies/${company.id}/imports/${fileId}/original.xlsx`;
      const rows = [];
      const sales = [];
      const rowCount = 34 + employeeIndex * 7 + monthIndex * 3;
      for (let index = 0; index < rowCount; index += 1) {
        const day = 1 + Math.floor(random() * 27);
        const date = `${month}-${String(day).padStart(2, '0')}`;
        const network = pick(networks);
        const participant = pick(participants);
        const product = pick(products);
        const quantity = 2 + Math.floor(random() * 45);
        const unitPrice = 320 + Math.floor(random() * 1700);
        const amount = quantity * unitPrice;
        const district = pick(districts);
        const row = { 'Дата': date, 'ИНН участника': `780${String(1000000 + index).padStart(7, '0')}`, 'Наименование участника': participant, 'Субъект РФ': monthIndex % 4 === 3 ? 'Ленинградская область' : 'Санкт-Петербург', 'Адрес': `Санкт-Петербург, ${district}, Демонстрационная ул., ${index + 1}`, 'МД: Район города': district, 'Канал продаж': pick(['Аптеки', 'Дистрибьютор', 'Интернет']), 'БАД_Имя': product, 'Сеть': network, 'Итог КОЛИЧЕСТВО, шт': quantity, 'Итог СУММА ПРОДАЖ, руб.': amount, 'Город': 'Санкт-Петербург', 'Агент': employee.fullName };
        rows.push(row);
        sales.push({ companyId: company.id, membershipId: employee.id, importFileId: fileId, date: new Date(`${date}T00:00:00Z`), month, agent: employee.fullName, subject: row['Субъект РФ'], channel: row['Канал продаж'], network, participant, product, quantity, salesAmount: amount, rowNumber: index + 2, rowHash: createHash('sha256').update(JSON.stringify(row)).digest('hex'), extra: { 'ИНН участника': row['ИНН участника'], 'Адрес': row['Адрес'], 'МД: Район города': district, 'Город': 'Санкт-Петербург' } });
      }
      const worksheet = XLSX.utils.json_to_sheet(rows);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Data');
      const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
      const absolute = path.resolve(process.env.STORAGE_DIR || './storage', storageKey);
      await mkdir(path.dirname(absolute), { recursive: true });
      await writeFile(absolute, buffer);
      const analysis = { sheet: 'Data', rows: rows.length, agent: employee.fullName, agents: [employee.fullName], months: [{ month, rows: rows.length }], errors: [], duplicates: [], existingMonths: [], totalQuantity: sales.reduce((sum, row) => sum + row.quantity, 0), totalAmount: sales.reduce((sum, row) => sum + row.salesAmount, 0), confirmedMonths: [month], insertedRows: rows.length, skippedDuplicates: 0, repeatAction: 'append' };
      await prisma.importFile.create({ data: { id: fileId, batchId: batch.id, companyId: company.id, uploaderUserId: memberships[1].userId, ownerMembershipId: employee.id, originalName, storageKey, analysisKey: storageKey.replace('original.xlsx', 'rows.json'), sha256: createHash('sha256').update(buffer).digest('hex'), size: buffer.length, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', status: 'CONFIRMED', confirmedAt: new Date(`${month}-28T12:00:00Z`), analysis: analysis as unknown as Prisma.InputJsonValue } });
      await prisma.saleRecord.createMany({ data: sales });
      await writeFile(path.resolve(path.dirname(absolute), 'rows.json'), JSON.stringify(sales.map((row) => ({ ...row, date: row.date.toISOString().slice(0, 10), salesAmount: row.salesAmount }))));
      await prisma.auditLog.create({ data: { companyId: company.id, actorUserId: memberships[1].userId, action: 'import.appended', entityType: 'import_file', entityId: fileId, metadata: { month, inserted: rows.length } } });
    }
  }
  console.log('Демо-компания создана. Пароль всех аккаунтов: Demo123!');
  console.log('owner@pharma.demo · admin@pharma.demo · employee@pharma.demo · employee2@pharma.demo');
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
