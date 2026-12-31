import "server-only";

import net from "node:net";
import zlib from "node:zlib";

import type { AuctionTick } from "@/types/market";

const HOSTS: Array<[string, number]> = [
  ["218.75.126.9", 7709],
  ["180.153.18.171", 7709],
  ["115.238.90.165", 7709],
  ["123.125.108.14", 7709],
];

const CONNECT_TIMEOUT_MS = 4000;
const REQUEST_TIMEOUT_MS = 5000;

class TdxReader {
  private buffer = Buffer.alloc(0);
  private waiters: Array<{
    size: number;
    resolve: (value: Buffer) => void;
    reject: (error: Error) => void;
  }> = [];

  constructor(private readonly socket: net.Socket) {
    socket.on("data", (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.flush();
    });
    socket.on("error", (error) => this.fail(error));
    socket.on("close", () => this.fail(new Error("tdx socket closed")));
    socket.on("timeout", () => this.fail(new Error("tdx socket timeout")));
  }

  read(size: number): Promise<Buffer> {
    if (this.buffer.length >= size) {
      const out = this.buffer.subarray(0, size);
      this.buffer = this.buffer.subarray(size);
      return Promise.resolve(out);
    }
    return new Promise((resolve, reject) => {
      this.waiters.push({ size, resolve, reject });
    });
  }

  private fail(error: Error) {
    const waiters = this.waiters.splice(0);
    for (const waiter of waiters) waiter.reject(error);
  }

  private flush() {
    while (this.waiters.length > 0 && this.buffer.length >= this.waiters[0].size) {
      const waiter = this.waiters.shift();
      if (!waiter) break;
      const out = this.buffer.subarray(0, waiter.size);
      this.buffer = this.buffer.subarray(waiter.size);
      waiter.resolve(out);
    }
  }
}

let socket: net.Socket | null = null;
let reader: TdxReader | null = null;
let hostIndex = 0;
let msgId = 1;
let queue: Promise<unknown> = Promise.resolve();

export async function fetchTdxAuctionTicks(
  symbol: string,
  date: string,
): Promise<AuctionTick[]> {
  const run = queue.then(() => fetchTdxAuctionTicksNow(symbol, date));
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function fetchTdxAuctionTicksNow(
  symbol: string,
  date: string,
): Promise<AuctionTick[]> {
  const market = marketId(symbol);
  const code = symbol.slice(2);
  if (market == null || !/^\d{6}$/.test(code)) return [];

  let lastError: unknown;
  for (let attempt = 0; attempt < HOSTS.length; attempt += 1) {
    try {
      await ensureConnected();
      const body = await request(0x056a, auctionPayload(market, code));
      return parseAuctionTicks(body, date);
    } catch (error) {
      lastError = error;
      closeSocket();
      hostIndex = (hostIndex + 1) % HOSTS.length;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("tdx auction unavailable");
}

async function ensureConnected() {
  if (socket && reader && !socket.destroyed) return;
  const [host, port] = HOSTS[hostIndex] ?? HOSTS[0];
  const next = await connect(host, port);
  next.setTimeout(REQUEST_TIMEOUT_MS);
  socket = next;
  reader = new TdxReader(next);
  await request(0x000d, Buffer.from([0x01]));
}

async function request(cmd: number, data: Buffer): Promise<Buffer> {
  if (!socket || !reader) throw new Error("tdx socket missing");
  const current = reader;
  const packet = requestFrame(msgId, cmd, data);
  msgId = msgId >= 0x7fffffff ? 1 : msgId + 1;
  socket.write(packet);
  const header = await current.read(16);
  const zipLength = header.readUInt16LE(12);
  const length = header.readUInt16LE(14);
  const body = await current.read(zipLength);
  return zipLength === length ? body : zlib.inflateSync(body);
}

function parseAuctionTicks(body: Buffer, date: string): AuctionTick[] {
  if (body.length < 2) return [];
  const count = body.readUInt16LE(0);
  const ticks: AuctionTick[] = [];
  let lastSide: AuctionTick["unmatchedSide"] = null;
  for (let index = 0; index < count; index += 1) {
    const offset = 2 + index * 16;
    if (offset + 16 > body.length) break;
    const minute = body.readUInt16LE(offset);
    const price = roundPrice(body.readFloatLE(offset + 2));
    const matchVolume = body.readUInt32LE(offset + 6);
    const unmatchedSigned = body.readInt32LE(offset + 10);
    const second = body.readUInt8(offset + 15);
    const clock = formatClock(minute, second);
    if (!clock || clock < "09:15:00" || clock > "09:25:59" || price == null) {
      continue;
    }
    const unmatchedVolume = Math.abs(unmatchedSigned);
    const unmatchedSide: AuctionTick["unmatchedSide"] =
      unmatchedSigned > 0 ? "buy" : unmatchedSigned < 0 ? "sell" : lastSide;
    if (unmatchedSide) lastSide = unmatchedSide;
    ticks.push({
      time: `${date} ${clock}`,
      price,
      matchVolume,
      unmatchedVolume,
      unmatchedSide,
    });
  }
  return ticks;
}

function auctionPayload(market: number, code: string): Buffer {
  const data = Buffer.alloc(28);
  data[0] = market;
  Buffer.from(code, "ascii").copy(data, 2);
  data.writeUInt32LE(500, 24);
  return data;
}

function requestFrame(id: number, cmd: number, data: Buffer): Buffer {
  const buf = Buffer.alloc(12 + data.length);
  buf[0] = 0x0c;
  buf.writeUInt32LE(id, 1);
  buf[5] = 0x01;
  buf.writeUInt16LE(data.length + 2, 6);
  buf.writeUInt16LE(data.length + 2, 8);
  buf.writeUInt16LE(cmd, 10);
  data.copy(buf, 12);
  return buf;
}

function connect(host: string, port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const next = net.connect({ host, port });
    const timer = setTimeout(() => {
      next.destroy();
      reject(new Error("tdx connect timeout"));
    }, CONNECT_TIMEOUT_MS);
    next.once("connect", () => {
      clearTimeout(timer);
      resolve(next);
    });
    next.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

function closeSocket() {
  socket?.destroy();
  socket = null;
  reader = null;
}

function marketId(symbol: string): number | null {
  if (symbol.startsWith("sz")) return 0;
  if (symbol.startsWith("sh")) return 1;
  if (symbol.startsWith("bj")) return 2;
  return null;
}

function formatClock(minuteOfDay: number, second: number): string | null {
  if (!Number.isFinite(minuteOfDay) || minuteOfDay < 0 || minuteOfDay >= 24 * 60) {
    return null;
  }
  const hour = Math.floor(minuteOfDay / 60);
  const minute = minuteOfDay % 60;
  const safeSecond = Number.isFinite(second) ? Math.max(0, Math.min(59, second)) : 0;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:${String(safeSecond).padStart(2, "0")}`;
}

function roundPrice(value: number): number | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * 1000) / 1000;
}
