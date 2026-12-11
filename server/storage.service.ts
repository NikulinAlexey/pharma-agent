import { Injectable } from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { copyFile, cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { serverResource } from './common/resources';

@Injectable()
export class StorageService {
  readonly root = path.resolve(process.env.STORAGE_DIR || './storage');
  readonly templateRoot = serverResource('templates', 'regions');

  safePath(key: string) {
    const target = path.resolve(this.root, key);
    if (!target.startsWith(`${this.root}${path.sep}`)) throw new Error('Недопустимый путь хранилища');
    return target;
  }

  async save(key: string, sourcePath: string) {
    const target = this.safePath(key);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(sourcePath, target);
    return target;
  }

  async saveJson(key: string, value: unknown) {
    const target = this.safePath(key);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, JSON.stringify(value));
  }

  async readJson<T>(key: string): Promise<T> {
    return JSON.parse(await readFile(this.safePath(key), 'utf8')) as T;
  }

  stream(key: string) {
    return createReadStream(this.safePath(key));
  }

  async remove(key: string) {
    await rm(this.safePath(key), { force: true });
  }

  async copyMapTemplate(companyId: string) {
    const target = this.safePath(`companies/${companyId}/map`);
    await mkdir(path.dirname(target), { recursive: true });
    await cp(this.templateRoot, target, { recursive: true });
  }

  async removeCompany(companyId: string) {
    await rm(this.safePath(`companies/${companyId}`), { recursive: true, force: true });
  }

  async assertExists(key: string) {
    await stat(this.safePath(key));
  }
}
