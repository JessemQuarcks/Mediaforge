/**
 * Sandboxes for tests. jsdom has no workers, so the extension system starts
 * nothing there; these stand in:
 *
 * - `inlineSpawner` runs the guest (and so the extension) in the test's own
 *   thread, behind the same message port. Quick, and enough for everything
 *   but an extension that never returns.
 * - `threadSpawner` runs it in a real thread (a Node worker), which the
 *   editor can end mid-loop — as it does a browser's worker.
 */
import { MessageChannel as NodeChannel, Worker as NodeWorker } from "node:worker_threads";
import type { PortLike, Sandbox, Spawner } from "../lib/extensions/sandbox";
import { whenListening } from "../lib/extensions/sandbox";

const live = new Set<Sandbox>();
const track = (sandbox: Sandbox): Sandbox => {
  const kill = sandbox.kill;
  const tracked: Sandbox = {
    ...sandbox,
    kill: () => {
      live.delete(tracked);
      kill();
    },
  };
  live.add(tracked);
  return tracked;
};

/** How many test sandboxes are up right now. */
export const liveSandboxes = () => live.size;
/** End every sandbox a test left running. */
export const killSandboxes = () => [...live].forEach((s) => s.kill());

export const inlineSpawner: Spawner = (source) => {
  const channel = new NodeChannel();
  const scope: Record<string, unknown> = {};
  // The guest's source is "(…)(self);": run it with a scope of its own to be `self`.
  new Function("self", source)(scope); // NOSONAR: test stand-in for the sandbox, running the repository's own guest code
  (scope.onmessage as (event: { data: unknown }) => void)({ data: { port: channel.port2 } });
  let dead = false;
  return whenListening(
    track({
      port: channel.port1 as unknown as PortLike,
      isolation: "test",
      kill: () => {
        if (dead) return;
        dead = true;
        channel.port1.close();
        channel.port2.close();
      },
      onCrash: () => {},
    })
  );
};

/** What a Node worker needs to look like a browser's to the guest: `self`, and messages as events on `onmessage`. */
const SHIM = `
const { parentPort } = require("node:worker_threads");
globalThis.self = globalThis;
let handler = null;
Object.defineProperty(globalThis, "onmessage", { configurable: true, get: () => handler, set: (fn) => { handler = fn; } });
parentPort.on("message", (data) => { if (handler) handler({ data }); });
`;

export const threadSpawner: Spawner = (source) => {
  const worker = new NodeWorker(SHIM + source, { eval: true });
  const channel = new NodeChannel();
  const crashed: ((reason: string) => void)[] = [];
  let dead = false;
  worker.on("error", (error) => {
    if (!dead) crashed.forEach((listener) => listener(error.message));
  });
  worker.postMessage({ port: channel.port2 }, [channel.port2]);
  return whenListening(
    track({
      port: channel.port1 as unknown as PortLike,
      isolation: "test",
      kill: () => {
        if (dead) return;
        dead = true;
        channel.port1.close();
        void worker.terminate();
      },
      onCrash: (listener) => crashed.push(listener),
    })
  );
};
