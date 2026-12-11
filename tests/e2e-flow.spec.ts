import { afterAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import * as XLSX from 'xlsx';
import { REQUIRED_COLUMNS } from '../server/imports/import-parser';
import type { AnalyticsData, ImportBatch } from '../src/lib/types';

type ConfirmResult = { results: { status: string; inserted: number; skipped: number }[] };

const enabled = process.env.E2E === '1';
const prisma = new PrismaClient();
const base = process.env.E2E_BASE_URL || 'http://localhost:3001/api';
const companyIds = new Set<string>();

async function request<T = unknown>(route: string, options: { method?: string; body?: unknown; cookie?: string; status?: number } = {}) {
  const headers: Record<string, string> = {};
  if (options.cookie) headers.cookie = options.cookie;
  let body: BodyInit | undefined;
  if (options.body instanceof FormData) body = options.body;
  else if (options.body !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(options.body); }
  const response = await fetch(`${base}${route}`, { method: options.method || (body ? 'POST' : 'GET'), headers, body });
  const text = await response.text();
  let data: unknown = text;
  try { data = JSON.parse(text); } catch { /* binary or plain text */ }
  if (options.status !== undefined) expect(response.status, `${options.method || 'GET'} ${route}: ${text.slice(0, 500)}`).toBe(options.status);
  else {
    expect(response.status, `${options.method || 'GET'} ${route}: ${text.slice(0, 500)}`).toBeGreaterThanOrEqual(200);
    expect(response.status, `${options.method || 'GET'} ${route}: ${text.slice(0, 500)}`).toBeLessThan(300);
  }
  return { data: data as T, cookie: response.headers.get('set-cookie')?.split(';')[0], response };
}

async function verifyAndLogin(email: string, password: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  const token = `e2e-${crypto.randomUUID()}`;
  await prisma.emailToken.create({ data: { userId: user.id, type: 'VERIFY_EMAIL', tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 3600000) } });
  await request('/auth/verify-email', { body: { token } });
  return (await request('/auth/login', { body: { email, password } })).cookie!;
}

function salesFile() {
  const rows = [
    ['15.01.2030', 'Тестовый Сотрудник', 'Санкт-Петербург', 'Аптека', 'Апрель', 'ООО «Е2Е Аптека»', 'Витамин D3', 2, 1250.5],
    ['15.01.2030', 'Тестовый Сотрудник', 'Санкт-Петербург', 'Аптека', 'Апрель', 'ООО «Е2Е Аптека»', 'Витамин D3', 2, 1250.5],
  ];
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([[...REQUIRED_COLUMNS], ...rows]), 'Data');
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Не импортировать'], [999]]), 'СВОД');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

async function upload(cookie: string) {
  const form = new FormData();
  form.append('files', new Blob([salesFile()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'e2e-sales.xlsx');
  return (await request<ImportBatch>('/imports/upload', { body: form, cookie })).data;
}

async function confirm(cookie: string, batch: ImportBatch, repeatAction?: 'append' | 'replace', includeDuplicates = false) {
  const file = batch.files[0];
  expect(file.analysis.errors).toEqual([]);
  expect(file.analysis.agent).toBe('Тестовый Сотрудник');
  return (await request<ConfirmResult>(`/imports/batches/${batch.id}/confirm`, { cookie, body: { decisions: [{ fileId: file.id, monthConfirmed: true, agentConfirmed: false, repeatAction, includeDuplicates }] } })).data;
}

afterAll(async () => {
  for (const id of companyIds) {
    await prisma.company.deleteMany({ where: { id } });
    await rm(path.resolve(process.env.STORAGE_DIR || './storage', 'companies', id), { recursive: true, force: true });
  }
  await prisma.$disconnect();
});

describe('production-like company flow', () => {
  (enabled ? it : it.skip)('registers, verifies, invites, approves, imports and isolates tenants', async () => {
    const suffix = `${Date.now()}`.slice(-9);
    const password = 'E2ePass123!';
    const ownerEmail = `owner-${suffix}@e2e.test`;
    const employeeEmail = `employee-${suffix}@e2e.test`;
    const otherEmail = `other-${suffix}@e2e.test`;
    try {
      await request('/auth/register-company', { body: { companyName: `ООО «Е2Е ${suffix}»`, inn: `1${suffix}`, fullName: 'Тестовый Владелец', email: ownerEmail, password } });
      const owner = await prisma.user.findUniqueOrThrow({ where: { email: ownerEmail }, include: { membership: true } });
      companyIds.add(owner.membership!.companyId);
      const ownerCookie = await verifyAndLogin(ownerEmail, password);

      const invite = (await request<{ url: string }>('/company/invite', { cookie: ownerCookie })).data;
      const inviteToken = new URL(invite.url).pathname.split('/').pop()!;
      await request(`/invites/${inviteToken}/register`, { body: { email: employeeEmail, password, fullName: 'Тестовый Сотрудник', position: 'Медицинский представитель', city: 'Санкт-Петербург' } });
      await request('/auth/login', { body: { email: employeeEmail, password }, status: 401 });
      const employee = await prisma.user.findUniqueOrThrow({ where: { email: employeeEmail }, include: { membership: true } });
      const token = `e2e-${crypto.randomUUID()}`;
      await prisma.emailToken.create({ data: { userId: employee.id, type: 'VERIFY_EMAIL', tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 3600000) } });
      await request('/auth/verify-email', { body: { token } });
      await request('/auth/login', { body: { email: employeeEmail, password }, status: 401 });

      await request('/team', { cookie: ownerCookie });
      await request(`/team/${employee.membership!.id}/decision`, { cookie: ownerCookie, body: { approve: true } });
      const employeeCookie = (await request('/auth/login', { body: { email: employeeEmail, password } })).cookie!;

      const first = await upload(employeeCookie);
      expect(first.files[0].analysis.duplicates).toHaveLength(1);
      const confirmed = await confirm(employeeCookie, first);
      expect(confirmed.results[0]).toMatchObject({ status: 'confirmed', inserted: 1, skipped: 1 });
      let analytics = (await request<AnalyticsData>('/analytics?period=2030-01', { cookie: employeeCookie })).data;
      expect(analytics.kpi).toMatchObject({ amount: 1250.5, quantity: 2, rows: 1, participants: 1 });

      const appended = await upload(employeeCookie);
      expect(appended.files[0].analysis.existingMonths).toEqual(['2030-01']);
      expect((await confirm(employeeCookie, appended, 'append')).results[0]).toMatchObject({ inserted: 0, skipped: 2 });

      const replaced = await upload(employeeCookie);
      expect((await confirm(employeeCookie, replaced, 'replace', true)).results[0]).toMatchObject({ inserted: 2, skipped: 0 });
      analytics = (await request<AnalyticsData>('/analytics?period=2030-01', { cookie: employeeCookie })).data;
      expect(analytics.kpi).toMatchObject({ amount: 2501, quantity: 4, rows: 2 });
      const history = (await request<{ uploaderName?: string }[]>('/imports', { cookie: employeeCookie })).data;
      expect(history).toHaveLength(3);
      expect(history.every((file) => file.uploaderName === 'Тестовый Сотрудник')).toBe(true);

      const pdf = await request('/analytics/report.pdf?period=2030-01', { cookie: employeeCookie });
      expect(pdf.response.headers.get('content-type')).toContain('application/pdf');

      await request('/auth/register-company', { body: { companyName: `ООО «Другая ${suffix}»`, inn: `2${suffix}`, fullName: 'Другой Владелец', email: otherEmail, password } });
      const other = await prisma.user.findUniqueOrThrow({ where: { email: otherEmail }, include: { membership: true } });
      companyIds.add(other.membership!.companyId);
      const otherCookie = await verifyAndLogin(otherEmail, password);
      await request(`/imports/batches/${first.id}`, { cookie: otherCookie, status: 404 });
      const isolated = (await request<AnalyticsData>('/analytics?period=2030-01', { cookie: otherCookie })).data;
      expect(isolated.kpi).toMatchObject({ amount: 0, quantity: 0, rows: 0 });
    } finally {
      const testUsers = await prisma.user.findMany({ where: { email: { in: [ownerEmail, employeeEmail, otherEmail] } }, include: { membership: true } });
      testUsers.forEach((testUser) => { if (testUser.membership) companyIds.add(testUser.membership.companyId); });
      for (const id of companyIds) {
        await prisma.company.deleteMany({ where: { id } });
        await rm(path.resolve(process.env.STORAGE_DIR || './storage', 'companies', id), { recursive: true, force: true });
      }
      companyIds.clear();
    }
  }, 120000);
});
