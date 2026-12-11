import { existsSync } from 'node:fs';
import path from 'node:path';

export function serverResource(...segments: string[]) {
  const source = path.resolve(process.cwd(), 'server', ...segments);
  return existsSync(source) ? source : path.resolve(process.cwd(), 'dist', ...segments);
}
