import { build } from 'esbuild';
import { copyFile, cp, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';

await mkdir('dist', { recursive: true });
await build({
  entryPoints: ['server/dist/main.js'],
  outfile: 'dist/boot.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: false,
  legalComments: 'none',
  external: [
    '*.node',
    '@nestjs/microservices',
    '@nestjs/microservices/microservices-module.js',
    '@nestjs/websockets/socket-module.js',
  ],
  banner: {
    js: "import { createRequire as __pharmaCreateRequire } from 'node:module'; import { fileURLToPath as __pharmaFileURLToPath } from 'node:url'; import __pharmaPath from 'node:path'; const require = __pharmaCreateRequire(import.meta.url); const __filename = __pharmaFileURLToPath(import.meta.url); const __dirname = __pharmaPath.dirname(__filename);",
  },
});

await cp('server/assets', 'dist/assets', { recursive: true });
await cp('server/templates', 'dist/templates', { recursive: true });
await cp('prisma/migrations', 'dist/migrations', { recursive: true });
await copyFile('prisma/schema.prisma', 'dist/schema.prisma');

// PDFKit/fontkit resolve these files relative to the bundled entrypoint.
await copyFile('node_modules/unicode-properties/data.trie', 'dist/data.trie');
await mkdir('dist/data', { recursive: true });
await copyFile(
  'node_modules/pdfkit/js/data/sRGB_IEC61966_2_1.icc',
  'dist/data/sRGB_IEC61966_2_1.icc',
);
await cp('node_modules/pdfkit/js/standard-fonts', 'dist/standard-fonts', { recursive: true });

const generatedClient = 'node_modules/.prisma/client';
for (const file of await readdir(generatedClient)) {
  if (file.endsWith('.node') || file.endsWith('.wasm') || file === 'schema.prisma') {
    await copyFile(path.join(generatedClient, file), path.join('dist', file));
  }
}

console.log('Standalone server entrypoint: dist/boot.js');
