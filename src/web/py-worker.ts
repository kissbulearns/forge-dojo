/**
 * Runs learners' generated Python in the browser with Pyodide (WebAssembly). Nothing runs on the
 * server. After the packages are loaded the worker removes its own network functions (fetch,
 * XMLHttpRequest, WebSocket, ...), so a script cannot call the course API or anything else; the
 * page can stop the worker at any time (time limit, Stop button).
 */
const scope = globalThis as unknown as { postMessage: (m: unknown, t: Transferable[]) => void; onmessage: ((e: MessageEvent) => void) | null };

interface RunMsg {
  t: 'run';
  id: string;
  script: string;
  files: Array<{ name: string; data: ArrayBuffer }>;
}

const BASE = '/pyodide/';
let py: any;
let ready: Promise<void> | undefined;

const post = (m: unknown, transfer: Transferable[] = []) => scope.postMessage(m, transfer);

function cutNetwork(): void {
  const names = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'Worker', 'SharedWorker', 'BroadcastChannel', 'indexedDB', 'caches', 'WebTransport'];
  for (let o: any = globalThis; o; o = Object.getPrototypeOf(o)) {
    for (const k of names) {
      if (Object.prototype.hasOwnProperty.call(o, k)) {
        try {
          delete o[k];
        } catch {
          // not configurable
        }
        try {
          if (k in o) Object.defineProperty(o, k, { value: undefined, configurable: false, writable: false });
        } catch {
          // ignore
        }
      }
    }
  }
}

async function init(): Promise<void> {
  post({ t: 'status', text: 'Loading Python (first time about 25 MB, then cached)…' });
  const list = await (await fetch(`${BASE}dojo-packages.json`)).json();
  const mod = await import(/* webpackIgnore: true */ `${BASE}pyodide.mjs` as string);
  py = await mod.loadPyodide({ indexURL: BASE, stdin: () => null });
  post({ t: 'status', text: 'Loading pandas and openpyxl…' });
  await py.loadPackage(
    list.packages.map((f: string) => `${BASE}${f}`),
    { messageCallback: () => undefined, errorCallback: (m: string) => post({ t: 'status', text: m }) },
  );
  cutNetwork();
  post({ t: 'ready' });
}

async function run(m: RunMsg): Promise<void> {
  const dir = `/work/${m.id.replace(/[^\w-]/g, '')}`;
  const out: string[] = [];
  let exitCode = 0;
  const inputs = new Set<string>(['main.py']);
  py.FS.mkdirTree(dir);
  for (const f of m.files) {
    py.FS.writeFile(`${dir}/${f.name}`, new Uint8Array(f.data));
    inputs.add(f.name);
  }
  py.FS.writeFile(`${dir}/main.py`, m.script);
  py.FS.chdir(dir);
  py.setStdout({ batched: (s: string) => out.push(s) });
  py.setStderr({ batched: (s: string) => out.push(s) });
  const globals = py.toPy({ __name__: '__main__', __file__: 'main.py' });
  try {
    await py.runPythonAsync(m.script, { globals, filename: 'main.py' });
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    // Keep the useful end of the Python traceback.
    out.push(msg.split('\n').filter((l) => !/^\s+File "\/lib\/python/.test(l)).slice(-14).join('\n'));
    exitCode = /SystemExit: 0\b/.test(msg) ? 0 : 1;
  } finally {
    globals.destroy?.();
  }
  const files: Array<{ name: string; data: ArrayBuffer }> = [];
  for (const name of py.FS.readdir(dir) as string[]) {
    if (name === '.' || name === '..' || inputs.has(name) || files.length >= 10) continue;
    const p = `${dir}/${name}`;
    if (!py.FS.isFile(py.FS.stat(p).mode)) continue;
    const data = py.FS.readFile(p) as Uint8Array;
    if (data.length <= 10_000_000) files.push({ name, data: data.slice().buffer as ArrayBuffer });
  }
  py.FS.chdir('/');
  try {
    for (const name of py.FS.readdir(dir) as string[]) if (name !== '.' && name !== '..' && py.FS.isFile(py.FS.stat(`${dir}/${name}`).mode)) py.FS.unlink(`${dir}/${name}`);
  } catch {
    // a fresh folder per run anyway
  }
  post({ t: 'done', id: m.id, output: out.join('\n').slice(0, 40_000), exitCode, files }, files.map((f) => f.data));
}

scope.onmessage = async (e: MessageEvent) => {
  const m = e.data;
  try {
    if (!ready) ready = init();
    await ready;
    if (m?.t === 'run') await run(m as RunMsg);
  } catch (err) {
    post({ t: 'fail', id: m?.id, message: String((err as Error)?.message ?? err) });
  }
};
