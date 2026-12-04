/** Runs a script in the Python worker (Pyodide in the browser) with a time limit. */

export interface PyOutcome {
  output: string;
  exitCode: number | null;
  timedOut: boolean;
  files: Array<{ name: string; data: ArrayBuffer }>;
}

let worker: Worker | undefined;
let loaded = false;

function fresh(): Worker {
  worker?.terminate();
  loaded = false;
  worker = new Worker('/py-worker.js', { type: 'module' });
  return worker;
}

/** Stops a running script (and throws the interpreter away; the next run loads it again from cache). */
export function stopPython(): void {
  worker?.terminate();
  worker = undefined;
  loaded = false;
}

export function runPython(script: string, files: Array<{ name: string; data: ArrayBuffer }>, onStatus: (text: string) => void, timeoutSeconds = 60): Promise<PyOutcome> {
  const w = worker ?? fresh();
  const id = Math.random().toString(36).slice(2);
  return new Promise((resolve) => {
    let timer: number | undefined;
    const arm = (ms: number) => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        stopPython();
        resolve({ output: loaded ? `Stopped: the script ran longer than ${timeoutSeconds} seconds.` : 'Python did not load in time. Check the network to the course server and try again.', exitCode: null, timedOut: true, files: [] });
      }, ms);
    };
    arm(loaded ? timeoutSeconds * 1000 : 180_000);
    w.onmessage = (e) => {
      const m = e.data;
      if (m.t === 'status') onStatus(m.text);
      else if (m.t === 'ready') {
        loaded = true;
        onStatus('Running your script in the browser…');
        arm(timeoutSeconds * 1000);
      } else if (m.t === 'done' && m.id === id) {
        clearTimeout(timer);
        resolve({ output: m.output, exitCode: m.exitCode, timedOut: false, files: m.files });
      } else if (m.t === 'fail') {
        clearTimeout(timer);
        stopPython();
        resolve({ output: `Python could not run: ${m.message}`, exitCode: null, timedOut: false, files: [] });
      }
    };
    w.onerror = (e) => {
      clearTimeout(timer);
      stopPython();
      resolve({ output: `Python could not start: ${e.message || 'worker error'}`, exitCode: null, timedOut: false, files: [] });
    };
    if (loaded) onStatus('Running your script in the browser…');
    w.postMessage({ t: 'run', id, script, files }, files.map((f) => f.data));
  });
}

export const b64 = (buf: ArrayBuffer): string => {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
