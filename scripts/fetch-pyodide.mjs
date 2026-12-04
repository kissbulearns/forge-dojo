// Puts Pyodide (Python in the browser) with pandas and openpyxl into dist/web/pyodide, so the course
// can run learners' scripts in their browser without any internet access at the office.
//
// The runtime comes from the pyodide npm package. The wheels are downloaded once into .cache/pyodide
// and checked against the SHA-256 in pyodide-lock.json (Pyodide's own builds) or pinned below (PyPI).
// Usage: node scripts/fetch-pyodide.mjs [outDir]
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const pkgDir = dirname(require.resolve('pyodide/package.json'));
const version = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')).version;
const lock = JSON.parse(readFileSync(join(pkgDir, 'pyodide-lock.json'), 'utf8'));
const out = process.argv[2] ?? 'dist/web/pyodide';
const cache = join('.cache', 'pyodide', version);
mkdirSync(out, { recursive: true });
mkdirSync(cache, { recursive: true });

for (const f of ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']) copyFileSync(join(pkgDir, f), join(out, f));

// Pyodide-built packages and their dependencies.
const want = new Set();
const walk = (name) => {
  const p = lock.packages[name.toLowerCase()];
  if (!p) throw new Error(`${name} is not in pyodide-lock.json`);
  if (want.has(p.name)) return;
  want.add(p.name);
  p.depends.forEach(walk);
};
['pandas'].forEach(walk);
const files = [...want].map((n) => {
  const p = lock.packages[n.toLowerCase()];
  return { file: p.file_name, sha256: p.sha256, url: `https://cdn.jsdelivr.net/pyodide/v${version}/full/${p.file_name}` };
});
// Pure-Python wheels from PyPI (not part of the Pyodide distribution).
files.push(
  { file: 'et_xmlfile-2.0.0-py3-none-any.whl', sha256: '7a91720bc756843502c3b7504c77b8fe44217c85c537d85037f0f536151b2caa', url: 'https://files.pythonhosted.org/packages/c1/8b/5fe2cc11fee489817272089c4203e679c63b570a5aaeb18d852ae3cbba6a/et_xmlfile-2.0.0-py3-none-any.whl' },
  { file: 'openpyxl-3.1.5-py2.py3-none-any.whl', sha256: '5282c12b107bffeef825f4617dc029afaf41d0ea60823bbb665ef3079dc79de2', url: 'https://files.pythonhosted.org/packages/c0/da/977ded879c29cbd04de313843e76868e6e13408a94ed6b987245dc7c8506/openpyxl-3.1.5-py2.py3-none-any.whl' },
);

const sha = (buf) => createHash('sha256').update(buf).digest('hex');
for (const f of files) {
  const cached = join(cache, f.file);
  if (!existsSync(cached) || sha(readFileSync(cached)) !== f.sha256) {
    process.stdout.write(`downloading ${f.file} … `);
    const res = await fetch(f.url);
    if (!res.ok) throw new Error(`${f.url}: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (sha(buf) !== f.sha256) throw new Error(`${f.file}: checksum mismatch — not using it.`);
    writeFileSync(cached, buf);
    console.log(`${Math.round(buf.length / 1024)} KB`);
  }
  copyFileSync(cached, join(out, f.file));
}
// What the worker loads, in order.
writeFileSync(join(out, 'dojo-packages.json'), JSON.stringify({ version, packages: files.map((f) => f.file) }, null, 1));
console.log(`Pyodide ${version} with ${files.length} packages in ${out}`);
