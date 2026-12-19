/**
 * The collaboration server, put together: the HTTP API, the WebSocket
 * endpoint (`/ws`) that live rooms run over, and the database under both.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createApi } from "./api.ts";
import type { Database } from "./db.ts";
import { openDatabase, queries } from "./db.ts";
import type { RoomOptions } from "./rooms.ts";
import { DEFAULT_ROOMS, Rooms } from "./rooms.ts";
import type { WsOptions } from "./ws.ts";
import { DEFAULT_WS, acceptUpgrade } from "./ws.ts";

export interface CollabOptions {
  /** A database, or the path of one (":memory:" for one that lasts as long as the process). */
  db: Database | string;
  /** Origins whose pages may use the server; "*" for any. Requests with no Origin (not from a browser) are let through. */
  origins: string[] | "*";
  ws?: Partial<WsOptions>;
  rooms?: Partial<RoomOptions>;
  maxDocBytes?: number;
  log?: (message: string) => void;
}

export const createCollabServer = (options: CollabOptions) => {
  const db = typeof options.db === "string" ? openDatabase(options.db) : options.db;
  const q = queries(db);
  const log = options.log ?? (() => {});
  const rooms = new Rooms(q, { ...DEFAULT_ROOMS, ...options.rooms }, log);
  const wsOptions = { ...DEFAULT_WS, ...options.ws };
  const api = createApi(q, rooms, { origins: options.origins, maxDocBytes: options.maxDocBytes ?? 48 * 1024 * 1024 });

  const server = createServer((req, res) => {
    void api.handle(req, res);
  });
  server.on("upgrade", (req, socket) => {
    const url = new URL(req.url ?? "/", "http://local");
    if (url.pathname !== "/ws") {
      socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    const ws = acceptUpgrade(req, socket, wsOptions, (r) => {
      const origin = r.headers.origin;
      return origin === undefined || api.allowOrigin(origin);
    });
    if (ws) rooms.attach(ws);
  });

  // Expired sessions are cleared out now and then.
  const sweeper = setInterval(() => q.deleteExpiredSessions.run(Date.now()), 60 * 60 * 1000);
  sweeper.unref?.();

  return {
    server,
    rooms,
    q,
    db,
    listen: (port: number, host = "127.0.0.1"): Promise<AddressInfo> =>
      new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => resolve(server.address() as AddressInfo));
      }),
    /** Stop: every changed document written, every connection closed. */
    close: (): Promise<void> =>
      new Promise((resolve) => {
        clearInterval(sweeper);
        rooms.flush();
        rooms.closeAll();
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
};
