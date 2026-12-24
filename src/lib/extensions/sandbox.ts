/**
 * Where an extension's code runs: a worker thread of its own, so nothing it
 * does — a loop that never ends, an exception, a mountain of memory churn —
 * runs on the thread the editor draws and listens on. The editor talks to
 * it over one message port and can end it at any moment, whatever it is in
 * the middle of.
 *
 * Two ways to make one, the stricter tried first:
 *
 * - **"frame"**: the worker is started from inside a hidden `<iframe
 *   sandbox>`. Such a frame has an origin of its own that matches nothing,
 *   so neither it nor its worker can open the editor's storage (IndexedDB,
 *   caches) or read its cookies; and its content policy forbids every
 *   network request and every script that isn't the sandbox's own. The
 *   frame itself runs four lines that start the worker and pass the port on.
 * - **"worker"**: a plain worker, where the frame can't be had (a content
 *   policy of the page's own that forbids it, an old engine). It is still
 *   another thread, still ended on demand, and the guest still removes the
 *   network and storage from its scope before the extension runs — but that
 *   is the only wall there, and the editor says so wherever it lists the
 *   extension.
 *
 * Where there are no workers at all (tests), nothing is started: tests
 * bring a spawner of their own (see `setSpawner`).
 */
import { tr } from "../../i18n";
import { ExtensionError } from "./api";
import { guestSource } from "./guest";

export interface PortLike {
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
  onmessage: ((event: { data: unknown }) => void) | null;
  close?: () => void;
}

export type Isolation = "frame" | "worker" | "test";

/** A running sandbox: the port to its guest, and the switch that ends it. */
export interface Sandbox {
  port: PortLike;
  isolation: Isolation;
  /** End it now, whatever it is doing. Safe to call twice. */
  kill: () => void;
  /** Called if the sandbox dies on its own (its script could not even start). */
  onCrash: (listener: (reason: string) => void) => void;
}

export type Spawner = (source: string) => Promise<Sandbox>;

/** How long a frame gets to say it is up before the plain worker is used instead. */
const FRAME_TIMEOUT = 4000;

/** No network, no plugins, no frames, no forms: only the sandbox's own inline starter and the worker it makes from a blob. */
const FRAME_POLICY = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; child-src blob:; connect-src 'none'; img-src 'none'; media-src 'none'; font-src 'none'; style-src 'none'; form-action 'none'; base-uri 'none'";

/** The frame's whole program: take the guest's source and a port from the editor, start the worker, hand the port on. */
const FRAME_SCRIPT = `
onmessage = function (e) {
  if (e.source !== parent || !e.data || typeof e.data.source !== "string") return;
  onmessage = null;
  try {
    var w = new Worker(URL.createObjectURL(new Blob([e.data.source], { type: "text/javascript" })));
    w.onerror = function (err) { parent.postMessage({ sandbox: "crashed", reason: String((err && err.message) || "") }, "*"); };
    w.postMessage({ port: e.data.port }, [e.data.port]);
    parent.postMessage({ sandbox: "started" }, "*");
  } catch (err) {
    parent.postMessage({ sandbox: "refused", reason: String((err && err.message) || err) }, "*");
  }
};
parent.postMessage({ sandbox: "up" }, "*");
`;

const frameDocument = () => `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${FRAME_POLICY}"></head><body><script>${FRAME_SCRIPT}</script></body></html>`;

/** A sandbox in a frame with no origin. Rejects where the browser won't have it. */
const spawnFrame = (source: string): Promise<Sandbox> =>
  new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.style.display = "none";
    frame.dataset.extensionSandbox = "";
    const channel = new MessageChannel();
    let settled = false;
    let dead = false;
    const crashed: ((reason: string) => void)[] = [];
    const kill = () => {
      if (dead) return;
      dead = true;
      window.removeEventListener("message", onMessage);
      window.clearTimeout(timer);
      channel.port1.onmessage = null;
      channel.port1.close();
      // The frame's document goes, and its worker with it — mid-loop or not.
      frame.remove();
    };
    const fail = (reason: string) => {
      if (settled) return;
      settled = true;
      kill();
      reject(new ExtensionError(reason));
    };
    const onMessage = (event: MessageEvent) => {
      // Only this frame's own starter is listened to. The frame has no origin of its own: its messages say "null".
      if (event.source !== frame.contentWindow || event.origin !== "null") return;
      const data = event.data as { sandbox?: string; reason?: string } | null;
      if (!data || typeof data.sandbox !== "string") return;
      if (data.sandbox === "up") {
        // The frame has no origin to name, so "*": the message goes to this frame's own window and nowhere else.
        frame.contentWindow?.postMessage({ source, port: channel.port2 }, "*", [channel.port2]); // NOSONAR
      } else if (data.sandbox === "started") {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve({ port: channel.port1 as unknown as PortLike, isolation: "frame", kill, onCrash: (listener) => crashed.push(listener) });
      } else if (data.sandbox === "refused") {
        fail(data.reason ?? "");
      } else if (data.sandbox === "crashed") {
        if (!settled) fail(data.reason ?? "");
        else if (!dead) crashed.forEach((listener) => listener(data.reason ?? ""));
      }
    };
    const timer = window.setTimeout(() => fail("timeout"), FRAME_TIMEOUT);
    window.addEventListener("message", onMessage);
    frame.srcdoc = frameDocument();
    document.body.appendChild(frame);
  });

/** A sandbox in a plain worker. */
const spawnWorker = async (source: string): Promise<Sandbox> => {
  const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  let worker: Worker;
  try {
    worker = new Worker(url);
  } finally {
    // The worker has its script (or never will): the address is no longer needed.
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
  const channel = new MessageChannel();
  let dead = false;
  const crashed: ((reason: string) => void)[] = [];
  worker.onerror = (event) => {
    event.preventDefault?.();
    if (!dead) crashed.forEach((listener) => listener(event.message ?? ""));
  };
  worker.postMessage({ port: channel.port2 }, [channel.port2]);
  return {
    port: channel.port1 as unknown as PortLike,
    isolation: "worker",
    kill: () => {
      if (dead) return;
      dead = true;
      channel.port1.onmessage = null;
      channel.port1.close();
      worker.terminate();
    },
    onCrash: (listener) => crashed.push(listener),
  };
};

/**
 * The sandbox once its guest has said it is listening. A worker that could
 * not load its script never says so: that is how a sandbox the browser
 * quietly refused is told from one that works.
 */
export const whenListening = (sandbox: Sandbox, ms = FRAME_TIMEOUT): Promise<Sandbox> =>
  new Promise((resolve, reject) => {
    let done = false;
    const fail = (reason: string) => {
      // Once it is in use, its failures are its user's to hear.
      if (done) return;
      done = true;
      clearTimeout(timer);
      sandbox.port.onmessage = null;
      sandbox.kill();
      reject(new ExtensionError(reason));
    };
    const timer = setTimeout(() => fail("timeout"), ms);
    sandbox.onCrash((reason) => fail(reason));
    sandbox.port.onmessage = (event) => {
      if (done || (event.data as { t?: unknown } | null)?.t !== "hello") return;
      done = true;
      clearTimeout(timer);
      sandbox.port.onmessage = null;
      resolve(sandbox);
    };
  });

/** Can this engine run a sandbox at all? (Not jsdom: it has no workers.) */
export const canSandbox = (): boolean =>
  typeof Worker !== "undefined" && typeof window !== "undefined" && typeof Blob !== "undefined" && typeof MessageChannel !== "undefined" && !/jsdom/i.test(navigator.userAgent);

/** Once the frame has been refused here it will be again: go straight to the worker. */
let frameRefused = false;

const spawnBrowser: Spawner = async (source) => {
  if (!canSandbox()) throw new ExtensionError(tr("extensions.sandbox.cantRunHere"));
  if (!frameRefused) {
    try {
      return await whenListening(await spawnFrame(source));
    } catch {
      frameRefused = true;
    }
  }
  return whenListening(await spawnWorker(source));
};

let spawner: Spawner = spawnBrowser;

/** Start a sandbox with the guest in it, waiting for the editor's port. */
export const spawnSandbox = (): Promise<Sandbox> => spawner(guestSource());

/** Tests: start sandboxes some other way (in this thread, in a Node worker). Null puts the browser's own back. */
export const setSpawner = (next: Spawner | null) => {
  spawner = next ?? spawnBrowser;
  frameRefused = false;
};

/** Whether extensions can run here, with the spawner in place. */
export const sandboxAvailable = (): boolean => spawner !== spawnBrowser || canSandbox();
