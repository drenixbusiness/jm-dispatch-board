// Bundles the server and the CLI tools with esbuild.
// @jm/shared is inlined; npm dependencies stay external (installed with `npm ci --omit=dev`).
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const pkg = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'));
const external = Object.keys(pkg.dependencies ?? {}).filter((d) => d !== '@jm/shared');

await build({
  entryPoints: {
    main: join(here, 'src/main.ts'),
    'tools/setup-sheets': join(root, 'tools/setup-sheets/index.ts'),
    'tools/migrate': join(root, 'tools/migrate/index.ts'),
    'tools/sheet-mode': join(root, 'tools/sheet-mode/index.ts'),
    'tools/create-admin': join(root, 'tools/create-admin/index.ts'),
    'tools/backup': join(root, 'tools/backup/index.ts'),
  },
  outdir: join(here, 'dist'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  external,
  banner: {
    // Some CJS dependencies use require(); give ESM output a require.
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  logLevel: 'info',
});
