/**
 * Runs heavy sums beside the game instead of inside it, so nothing stutters.
 *
 * A set of jobs is one function that returns them. Its text is all that reaches
 * the other thread, so it may use nothing from outside itself. Where a browser
 * refuses, the same jobs run right here, just less smoothly.
 */
import { stir } from './files';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Jobs = Record<string, (...args: any[]) => unknown>;

export type Remote<T extends Jobs> = {
  [K in keyof T]: (...args: Parameters<T[K]>) => Promise<Awaited<ReturnType<T[K]>>>;
};

interface Waiting {
  name: string;
  args: unknown[];
  done: (value: unknown) => void;
  fail: (why: unknown) => void;
}

/** The far end: do what is asked, and hand big arrays back without copying them. */
const HARNESS = `
const buffers = (v, out) => {
  if (ArrayBuffer.isView(v)) out.add(v.buffer);
  else if (v && typeof v === 'object') for (const k of Object.values(v)) buffers(k, out);
  return out;
};
onmessage = async ({ data: [id, name, args] }) => {
  try {
    const value = await jobs[name](...args);
    postMessage([id, true, value], [...buffers(value, new Set())]);
  } catch (err) {
    postMessage([id, false, String(err)]);
  }
};
postMessage([0, true]);`;

/** A thread that has not said hello after this many milliseconds never will. */
const HELLO = 5000;

/** One that has to fetch a tool first gets this long. */
const HELLO_TOOL = 40000;

/**
 * `make`'s jobs on a thread of their own, and `stop` to end it. With `tool`, the
 * address of a module, the thread imports that first and hands it to `make`. Back
 * here there is no tool: jobs must then fail, or do without.
 */
export function offThread<T extends Jobs, M = unknown>(make: (tool?: M) => T, tool?: string): { jobs: Remote<T>; stop: () => void } {
  const waiting = new Map<number, Waiting>();
  let local: T | null = null;
  let worker: Worker | null = null;
  let next = 0;
  let awake = false;

  const here = (w: Waiting): void => {
    local ??= make();
    const job = local[w.name];
    // Not at once: whoever asked is still in the middle of something.
    setTimeout(() => {
      try {
        Promise.resolve(job(...w.args)).then(w.done, w.fail);
      } catch (err) {
        w.fail(err);
      }
    }, 0);
  };

  /** It would not start, or fell over: everything still open is done here, in the same order. */
  const giveUp = (): void => {
    worker?.terminate();
    worker = null;
    const open = [...waiting.values()];
    waiting.clear();
    open.forEach(here);
  };

  try {
    // Some builds wrap functions in a small naming helper; give it one.
    const start = tool ? `import * as tool from ${JSON.stringify(tool)};\n` : 'const tool = undefined;\n';
    const code = `${start}const __name = (f) => f;\nconst jobs = (${make.toString()})(tool);\n${HARNESS}`;
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    worker = new Worker(url, { type: tool ? 'module' : 'classic' });
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    worker.onmessage = ({ data: [id, ok, value] }: MessageEvent<[number, boolean, unknown]>) => {
      awake = true;
      stir();
      const w = waiting.get(id);
      waiting.delete(id);
      if (ok) w?.done(value);
      else w?.fail(new Error(String(value)));
    };
    worker.onerror = (err) => {
      err.preventDefault();
      giveUp();
    };
    // Some pages take a worker without a word and never run it. Its hello may be stuck
    // behind work of ours, so look twice.
    const look = (wait: number, last: boolean): void => {
      setTimeout(() => {
        if (awake || !worker) return;
        if (!last) {
          look(1500, true);
          return;
        }
        console.warn('[off-thread] no answer, working here instead');
        giveUp();
      }, wait);
    };
    look(tool ? HELLO_TOOL : HELLO, false);
  } catch {
    worker = null;
  }

  const ask = (name: string, args: unknown[]): Promise<unknown> => new Promise((done, fail) => {
    const w: Waiting = { name, args, done, fail };
    if (!worker) {
      here(w);
      return;
    }
    waiting.set(++next, w);
    worker.postMessage([next, name, args]);
  });

  return {
    jobs: new Proxy({} as Remote<T>, { get: (_t, name) => (...args: unknown[]) => ask(String(name), args) }),
    stop: () => {
      worker?.terminate();
      worker = null;
      waiting.clear();
    },
  };
}
