/**
 * For the collaboration server's tests: a server on a free port with a
 * database in memory, a small API client, and WebSocket clients whose
 * messages can be waited for.
 */
import { createConnection } from "node:net";
import type { Doc } from "../src/lib/collab/changes.ts";
import type { ServerMessage } from "../src/lib/collab/protocol.ts";
import { PROTOCOL_VERSION } from "../src/lib/collab/protocol.ts";
import type { CollabOptions } from "./app.ts";
import { createCollabServer } from "./app.ts";

export const ORIGIN = "http://editor.test";

export const startServer = async (options: Partial<CollabOptions> = {}) => {
  const collab = createCollabServer({ db: ":memory:", origins: [ORIGIN], rooms: { saveMs: 20, unloadMs: 50, helloMs: 2000, maxPerSecond: 500 }, ...options });
  const address = await collab.listen(0);
  const base = `http://127.0.0.1:${address.port}`;
  return { ...collab, base, port: address.port, wsUrl: `ws://127.0.0.1:${address.port}/ws` };
};

export type Server = Awaited<ReturnType<typeof startServer>>;

export interface ApiResult<T = Record<string, unknown>> {
  status: number;
  body: T;
  headers: Headers;
}

/** Call the API as `token` (or nobody). */
export const call = async <T = Record<string, unknown>>(server: Server, method: string, path: string, body?: unknown, token?: string, headers: Record<string, string> = {}): Promise<ApiResult<T>> => {
  const res = await fetch(server.base + path, {
    method,
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as T, headers: res.headers };
};

let people = 0;
/** A new account, signed in. */
export const register = async (server: Server, name = `Person ${(people += 1)}`) => {
  const email = `${name.toLowerCase().replace(/\W+/g, ".")}.${people}@example.com`;
  const res = await call<{ token: string; user: { id: string; name: string; email: string; color: string } }>(server, "POST", "/api/auth/register", { email, name, password: "correct horse battery" });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { ...res.body, email, password: "correct horse battery" };
};

export const sampleDoc = (): Doc => ({
  designs: [
    {
      id: "d1",
      name: "Jar",
      width: 60,
      height: 30,
      elements: [
        { id: "t1", type: "text", name: "Title", text: "Lemon", x: 2, y: 2, width: 40, height: 8 },
        { id: "s1", type: "shape", name: "Box", fill: "#336699", x: 0, y: 0, width: 10, height: 10 },
      ],
    },
  ],
  print: { startNumber: 1, count: 10, gap: 4 },
});

/** A project of `owner`'s, with `members` added at the roles given. */
export const project = async (server: Server, owner: { token: string }, members: { person: { token: string; email: string; user: { id: string } }; role: "editor" | "viewer" }[] = []) => {
  const res = await call<{ project: { id: string } }>(server, "POST", "/api/projects", { name: "Shared jar", doc: sampleDoc() }, owner.token);
  if (res.status !== 201) throw new Error(`create failed: ${res.status}`);
  const id = res.body.project.id;
  for (const m of members) {
    const invite = await call<{ invite: { id: string } }>(server, "POST", `/api/projects/${id}/invites`, { email: m.person.email, role: m.role }, owner.token);
    await call(server, "POST", `/api/invites/${invite.body.invite.id}/accept`, undefined, m.person.token);
  }
  return id;
};

/** A WebSocket client that keeps every message, to be waited for. */
export class Peer {
  messages: ServerMessage[] = [];
  closed: { code: number; reason: string } | null = null;
  ws: WebSocket;
  private waiters: (() => void)[] = [];

  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.onmessage = (e) => {
      this.messages.push(JSON.parse(String(e.data)) as ServerMessage);
      this.wake();
    };
    this.ws.onclose = (e) => {
      this.closed = { code: e.code, reason: e.reason };
      this.wake();
    };
  }

  private wake() {
    const w = this.waiters;
    this.waiters = [];
    w.forEach((f) => f());
  }

  opened(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.ws.readyState === WebSocket.OPEN) return resolve();
      this.ws.addEventListener("open", () => resolve(), { once: true });
      this.ws.addEventListener("error", () => reject(new Error("socket error")), { once: true });
    });
  }

  send(message: unknown) {
    this.ws.send(typeof message === "string" ? message : JSON.stringify(message));
  }

  /** The first message (from `from` on) that `test` accepts. */
  async next<T extends ServerMessage["t"]>(t: T, test: (m: Extract<ServerMessage, { t: T }>) => boolean = () => true, ms = 3000): Promise<Extract<ServerMessage, { t: T }>> {
    const deadline = Date.now() + ms;
    for (;;) {
      const found = this.messages.find((m): m is Extract<ServerMessage, { t: T }> => m.t === t && test(m as Extract<ServerMessage, { t: T }>));
      if (found) {
        this.messages.splice(this.messages.indexOf(found), 1);
        return found;
      }
      if (this.closed) throw new Error(`closed (${this.closed.code}) while waiting for ${t}: ${JSON.stringify(this.messages)}`);
      const left = deadline - Date.now();
      if (left <= 0) throw new Error(`no ${t} within ${ms} ms; had ${JSON.stringify(this.messages).slice(0, 500)}`);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        this.waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }

  /** Nothing of kind `t` arrives within `ms`. */
  async none(t: ServerMessage["t"], ms = 150): Promise<boolean> {
    await new Promise((r) => setTimeout(r, ms));
    return !this.messages.some((m) => m.t === t);
  }

  async whenClosed(ms = 3000) {
    const deadline = Date.now() + ms;
    while (!this.closed && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    return this.closed;
  }

  close() {
    if (this.ws.readyState <= WebSocket.OPEN) this.ws.close();
  }
}

/** A client connected to `projectId` as `token`, welcome received. */
export const join = async (server: Server, token: string, projectId: string) => {
  const peer = new Peer(server.wsUrl);
  await peer.opened();
  peer.send({ t: "hello", v: PROTOCOL_VERSION, token, project: projectId });
  const welcome = await peer.next("welcome");
  return { peer, welcome };
};

/**
 * A raw TCP connection that has done the WebSocket handshake: for frames a
 * well-behaved client would never send.
 */
export const rawSocket = (server: Server, headers: Record<string, string> = {}) =>
  new Promise<{ socket: ReturnType<typeof createConnection>; response: string; data: () => Buffer }>((resolve, reject) => {
    const socket = createConnection(server.port, "127.0.0.1");
    let buffer = Buffer.alloc(0);
    let handshake = "";
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!handshake) {
        const end = buffer.indexOf("\r\n\r\n");
        if (end < 0) return;
        handshake = buffer.subarray(0, end).toString();
        buffer = buffer.subarray(end + 4);
        resolve({ socket, response: handshake, data: () => buffer });
      }
    });
    socket.on("error", reject);
    const extra = Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join("");
    socket.write(`GET /ws HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n${extra}\r\n`);
  });

/** A client frame: masked (unless told not to), FIN set unless `more`. */
export const frame = (opcode: number, payload: Buffer, { masked = true, more = false } = {}): Buffer => {
  const len = payload.length;
  const head = len < 126 ? Buffer.alloc(2) : Buffer.alloc(4);
  head[0] = (more ? 0 : 0x80) | opcode;
  if (len < 126) head[1] = len;
  else {
    head[1] = 126;
    head.writeUInt16BE(len, 2);
  }
  if (masked) head[1] |= 0x80;
  if (!masked) return Buffer.concat([head, payload]);
  const mask = Buffer.from([1, 2, 3, 4]);
  const body = Buffer.from(payload.map((b, i) => b ^ mask[i & 3]));
  return Buffer.concat([head, mask, body]);
};
