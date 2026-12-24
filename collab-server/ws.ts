/**
 * WebSocket connections (RFC 6455), server side, text messages only — all
 * the collaboration server needs, without a dependency.
 *
 * Strict where the protocol is: a client's frames must be masked, control
 * frames short and unfragmented, text valid UTF-8, a message no larger than
 * `maxMessage`. Anything else closes the connection with the code the RFC
 * gives for it. Pings keep a connection honest: one that doesn't answer
 * within `timeoutMs` is dropped. No extensions (no compression) are
 * offered, so none are negotiated.
 */
import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

const OP_CONT = 0x0;
const OP_TEXT = 0x1;
const OP_BINARY = 0x2;
const OP_CLOSE = 0x8;
const OP_PING = 0x9;
const OP_PONG = 0xa;

export const CLOSE = {
  normal: 1000,
  goingAway: 1001,
  protocol: 1002,
  unsupported: 1003,
  badData: 1007,
  policy: 1008,
  tooBig: 1009,
  error: 1011,
};

export interface WsOptions {
  /** The largest message accepted, in bytes. */
  maxMessage: number;
  /** How often to ping, in ms. */
  pingMs: number;
  /** How long a ping may go unanswered before the connection is dropped, in ms. */
  timeoutMs: number;
  /** More than this many bytes waiting to be written means the other end isn't reading: dropped. */
  maxBuffered: number;
}

export const DEFAULT_WS: WsOptions = { maxMessage: 16 * 1024 * 1024, pingMs: 25_000, timeoutMs: 60_000, maxBuffered: 64 * 1024 * 1024 };

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** One open WebSocket connection. */
export class WsConnection {
  onMessage: ((text: string) => void) | null = null;
  onClose: ((code: number, reason: string) => void) | null = null;
  readonly remote: string;
  private socket: Duplex;
  private options: WsOptions;
  private buffer: Buffer = Buffer.alloc(0);
  private fragments: Buffer[] = [];
  private fragmentBytes = 0;
  private fragmenting = false;
  private closed = false;
  private closeSent = false;
  private lastHeard = Date.now();
  private pinger: ReturnType<typeof setInterval>;

  constructor(socket: Duplex, remote: string, options: WsOptions) {
    this.socket = socket;
    this.remote = remote;
    this.options = options;
    socket.on("data", (chunk: Buffer) => this.receive(chunk));
    socket.on("close", () => this.finish(CLOSE.goingAway, ""));
    socket.on("error", () => this.finish(CLOSE.error, ""));
    this.pinger = setInterval(() => {
      if (Date.now() - this.lastHeard > this.options.timeoutMs) return this.drop(CLOSE.goingAway, "timeout");
      this.frame(OP_PING, Buffer.alloc(0));
    }, options.pingMs);
    this.pinger.unref?.();
  }

  get open(): boolean {
    return !this.closed && !this.closeSent;
  }

  send(text: string): void {
    if (!this.open) return;
    if (this.socket.writableLength > this.options.maxBuffered) return this.drop(CLOSE.policy, "not reading");
    this.frame(OP_TEXT, Buffer.from(text, "utf8"));
  }

  /** Close politely: a close frame, then the socket once the other end answers (or shortly after). */
  close(code: number = CLOSE.normal, reason = ""): void {
    if (this.closed || this.closeSent) return;
    this.closeSent = true;
    const why = Buffer.from(reason.slice(0, 100), "utf8");
    const payload = Buffer.alloc(2 + why.length);
    payload.writeUInt16BE(code, 0);
    why.copy(payload, 2);
    this.frame(OP_CLOSE, payload);
    const timer = setTimeout(() => this.socket.destroy(), 2000);
    timer.unref?.();
  }

  /** Close at once: for a peer that broke the protocol or stopped answering. */
  drop(code: number, reason: string): void {
    if (!this.closeSent && !this.closed) this.close(code, reason);
    this.socket.end();
    this.finish(code, reason);
  }

  private finish(code: number, reason: string) {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.pinger);
    this.socket.destroy();
    this.onClose?.(code, reason);
  }

  private frame(opcode: number, payload: Buffer) {
    const len = payload.length;
    const head = len < 126 ? Buffer.alloc(2) : len < 65536 ? Buffer.alloc(4) : Buffer.alloc(10);
    head[0] = 0x80 | opcode;
    if (len < 126) head[1] = len;
    else if (len < 65536) {
      head[1] = 126;
      head.writeUInt16BE(len, 2);
    } else {
      head[1] = 127;
      head.writeBigUInt64BE(BigInt(len), 2);
    }
    try {
      this.socket.write(Buffer.concat([head, payload]));
    } catch {
      this.finish(CLOSE.error, "");
    }
  }

  private receive(chunk: Buffer) {
    if (this.closed) return;
    this.lastHeard = Date.now();
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    // A frame header claims a length before the bytes arrive: refuse one that is too long before waiting for it.
    while (!this.closed) {
      const b = this.buffer;
      if (b.length < 2) return;
      const fin = (b[0] & 0x80) !== 0;
      const rsv = b[0] & 0x70;
      const opcode = b[0] & 0x0f;
      const masked = (b[1] & 0x80) !== 0;
      let len = b[1] & 0x7f;
      let at = 2;
      if (rsv) return this.drop(CLOSE.protocol, "reserved bits");
      if (!masked) return this.drop(CLOSE.protocol, "unmasked frame");
      if (len === 126) {
        if (b.length < 4) return;
        len = b.readUInt16BE(2);
        at = 4;
      } else if (len === 127) {
        if (b.length < 10) return;
        const big = b.readBigUInt64BE(2);
        if (big > BigInt(this.options.maxMessage)) return this.drop(CLOSE.tooBig, "message too big");
        len = Number(big);
        at = 10;
      }
      const control = opcode >= 0x8;
      if (control && (len > 125 || !fin)) return this.drop(CLOSE.protocol, "bad control frame");
      if (!control && this.fragmentBytes + len > this.options.maxMessage) return this.drop(CLOSE.tooBig, "message too big");
      if (b.length < at + 4 + len) return;
      const mask = b.subarray(at, at + 4);
      const payload = Buffer.allocUnsafe(len);
      for (let i = 0; i < len; i += 1) payload[i] = b[at + 4 + i] ^ mask[i & 3];
      this.buffer = b.subarray(at + 4 + len);
      this.handle(opcode, fin, payload);
    }
  }

  private handle(opcode: number, fin: boolean, payload: Buffer) {
    switch (opcode) {
      case OP_PING:
        return this.frame(OP_PONG, payload);
      case OP_PONG:
        return;
      case OP_CLOSE: {
        const code = payload.length >= 2 ? payload.readUInt16BE(0) : CLOSE.normal;
        if (!this.closeSent) {
          this.closeSent = true;
          const echo = Buffer.alloc(2);
          echo.writeUInt16BE(code === 1005 ? CLOSE.normal : code, 0);
          this.frame(OP_CLOSE, echo);
        }
        this.socket.end();
        return this.finish(code, "");
      }
      case OP_BINARY:
        return this.drop(CLOSE.unsupported, "text only");
      case OP_TEXT:
        if (this.fragmenting) return this.drop(CLOSE.protocol, "expected continuation");
        if (fin) return this.deliver(payload);
        this.fragmenting = true;
        this.fragments = [payload];
        this.fragmentBytes = payload.length;
        return;
      case OP_CONT:
        if (!this.fragmenting) return this.drop(CLOSE.protocol, "unexpected continuation");
        this.fragments.push(payload);
        this.fragmentBytes += payload.length;
        if (!fin) return;
        this.fragmenting = false;
        this.deliver(Buffer.concat(this.fragments));
        this.fragments = [];
        this.fragmentBytes = 0;
        return;
      default:
        return this.drop(CLOSE.protocol, "unknown opcode");
    }
  }

  private deliver(payload: Buffer) {
    let text: string;
    try {
      text = utf8.decode(payload);
    } catch {
      return this.drop(CLOSE.badData, "invalid utf-8");
    }
    try {
      this.onMessage?.(text);
    } catch {
      this.drop(CLOSE.error, "");
    }
  }
}

/**
 * Answer an HTTP upgrade request with a WebSocket, or refuse it. `allow`
 * decides from the request (its Origin, say) whether to accept.
 */
export const acceptUpgrade = (req: IncomingMessage, socket: Duplex, options: WsOptions, allow: (req: IncomingMessage) => boolean): WsConnection | null => {
  const key = req.headers["sec-websocket-key"];
  const refuse = (status: string) => {
    socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    return null;
  };
  if (req.method !== "GET" || String(req.headers.upgrade).toLowerCase() !== "websocket" || typeof key !== "string" || !/^[A-Za-z0-9+/]{22}==$/.test(key)) {
    return refuse("400 Bad Request");
  }
  if (req.headers["sec-websocket-version"] !== "13") {
    socket.end("HTTP/1.1 426 Upgrade Required\r\nSec-WebSocket-Version: 13\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    return null;
  }
  if (!allow(req)) return refuse("403 Forbidden");
  const accept = createHash("sha1").update(key + GUID).digest("base64"); // NOSONAR: SHA-1 is required by RFC 6455 for Sec-WebSocket-Accept
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  const remote = req.socket.remoteAddress ?? "";
  return new WsConnection(socket, remote, options);
};
