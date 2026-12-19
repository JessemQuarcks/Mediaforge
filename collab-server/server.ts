/**
 * Start the collaboration server:
 *
 *   npm run collab
 *
 * Settings come from the environment:
 *   COLLAB_PORT     port to listen on (8787)
 *   COLLAB_HOST     address to listen on (127.0.0.1: this computer only; 0.0.0.0 for the network)
 *   COLLAB_DB       the database file (collab-server/data/collab.db)
 *   COLLAB_ORIGINS  comma-separated origins of the editor pages that may use it, or * for any
 *                   (the editor's own development and preview addresses)
 */
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createCollabServer } from "./app.ts";

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.COLLAB_PORT ?? 8787);
const host = process.env.COLLAB_HOST ?? "127.0.0.1";
const dbPath = resolve(process.env.COLLAB_DB ?? resolve(here, "data", "collab.db"));
const originsEnv = process.env.COLLAB_ORIGINS ?? "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173,tauri://localhost";
const origins = originsEnv.trim() === "*" ? "*" : originsEnv.split(",").map((o) => o.trim()).filter(Boolean);

mkdirSync(dirname(dbPath), { recursive: true });
const collab = createCollabServer({ db: dbPath, origins, log: (message) => console.log(`[collab] ${message}`) });
const address = await collab.listen(port, host);
console.log(`[collab] listening on http://${address.address}:${address.port} · database ${dbPath} · origins ${origins === "*" ? "any" : origins.join(", ")}`);

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  console.log("[collab] stopping…");
  await collab.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
