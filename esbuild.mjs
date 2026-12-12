import * as esbuild from 'esbuild';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';

const test = process.argv.includes('--test');
const common = { bundle: true, logLevel: 'warning' };
const node = { external: ['pg-native'] };

if (test) {
  await esbuild.build({
    ...common,
    ...node,
    entryPoints: readdirSync('test').filter((f) => f.endsWith('.test.ts')).map((f) => `test/${f}`),
    outdir: 'dist-test',
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    sourcemap: 'inline',
    outExtension: { '.js': '.cjs' },
  });
} else {
  mkdirSync('dist/web', { recursive: true });
  await Promise.all([
    esbuild.build({ ...common, ...node, entryPoints: ['src/server/main.ts'], outfile: 'dist/dojo.cjs', platform: 'node', format: 'cjs', target: 'node20' }),
    esbuild.build({ ...common, entryPoints: ['src/web/main.ts'], outfile: 'dist/web/app.js', platform: 'browser', format: 'iife', target: 'es2020', minify: true }),
    esbuild.build({ ...common, entryPoints: ['src/web/py-worker.ts'], outfile: 'dist/web/py-worker.js', platform: 'browser', format: 'esm', target: 'es2020', minify: true }),
    esbuild.build({ ...common, entryPoints: ['src/web/style.css'], outfile: 'dist/web/app.css', minify: true }),
  ]);
  copyFileSync('src/web/index.html', 'dist/web/index.html');
  copyFileSync('src/web/icon.svg', 'dist/web/icon.svg');
  copyFileSync('src/server/verify-windows.ps1', 'dist/verify-windows.ps1');
  // Python in the browser: the Pyodide runtime plus pandas and openpyxl (downloaded once, checksummed).
  if (!process.argv.includes('--no-pyodide') && !existsSync('dist/web/pyodide/dojo-packages.json')) execFileSync(process.execPath, ['scripts/fetch-pyodide.mjs'], { stdio: 'inherit' });
}
