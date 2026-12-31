import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface SkymobiPayRequest {
  readonly method: string;
  readonly path: string;
  readonly body: Buffer;
}

export interface SkymobiPayServer {
  readonly port: number;
  readonly requests: SkymobiPayRequest[];
  close(): Promise<void>;
}

const NETPAY_APP_ID = 480010;
const INSTALLED_NETPAY_VERSION = 386;
const SERVER_NETPAY_VERSION = 387;

function u32be(value: number): Buffer {
  const buf = Buffer.alloc(4);
  buf.writeUInt32BE(value >>> 0, 0);
  return buf;
}

function encodeTlv(type: number, value: Buffer): Buffer {
  return Buffer.concat([u32be(type), u32be(value.length), value]);
}

function parseTlvExact(body: Buffer): Map<number, Buffer> | null {
  const fields = new Map<number, Buffer>();
  let offset = 0;
  while (offset + 8 <= body.length) {
    const type = body.readUInt32BE(offset);
    const len = body.readUInt32BE(offset + 4);
    offset += 8;
    if (len > body.length - offset) return null;
    fields.set(type, Buffer.from(body.subarray(offset, offset + len)));
    offset += len;
  }
  return offset === body.length ? fields : null;
}

function readU32Be(value: Buffer | undefined): number | null {
  if (!value || value.length !== 4) return null;
  return value.readUInt32BE(0);
}

const NON_ENTITLING_BODY = Buffer.concat([
  encodeTlv(0x03f1, Buffer.from("000000006", "ascii")),
  encodeTlv(0x044f, Buffer.from([0x00, 0x00, 0x00, 0x00])),
]);

function buildPayOneBody(msgId: number): Buffer {
  return Buffer.concat([
    encodeTlv(100, u32be(200)),
    encodeTlv(101, u32be(msgId)),
    encodeTlv(200, Buffer.from([1])),
  ]);
}

function buildContinuationBody(txn: Buffer): Buffer {
  return Buffer.concat([
    encodeTlv(101, txn),
    encodeTlv(100, u32be(200)),
    encodeTlv(200, Buffer.from([12])),
  ]);
}

function buildPluginUpdateBody(txn: Buffer): Buffer {
  const updateItem = Buffer.concat([
    encodeTlv(113, u32be(NETPAY_APP_ID)),
    encodeTlv(114, u32be(1)),
    encodeTlv(115, u32be(NETPAY_APP_ID)),
    encodeTlv(116, u32be(SERVER_NETPAY_VERSION)),
    encodeTlv(117, u32be(0)),
  ]);
  return Buffer.concat([
    encodeTlv(101, txn),
    encodeTlv(100, u32be(203)),
    encodeTlv(200, Buffer.from([12])),
    encodeTlv(111, u32be(1)),
    encodeTlv(112, updateItem),
  ]);
}

function installedPluginVersion(fields: Map<number, Buffer>, appId: number): number | null {
  const pluginList = fields.get(0x046e);
  if (!pluginList) return null;
  const pluginFields = parseTlvExact(pluginList);
  if (!pluginFields) return null;
  if (readU32Be(pluginFields.get(0x03e9)) !== appId) return null;
  return readU32Be(pluginFields.get(0x046f));
}

function buildPayOneAsTlvBody(body: Buffer): Buffer {
  const fields = parseTlvExact(body);
  if (!fields) return Buffer.from(NON_ENTITLING_BODY);
  const stage = fields.get(0x0452)?.toString("ascii") ?? "";
  const txn = fields.get(0x045b);
  if (!txn || txn.length !== 4) return Buffer.from(NON_ENTITLING_BODY);

  if (stage === "REG") {
    if (installedPluginVersion(fields, NETPAY_APP_ID) === INSTALLED_NETPAY_VERSION) {
      return buildPluginUpdateBody(txn);
    }
    return buildContinuationBody(txn);
  }
  if (stage === "PROP") {
    return buildContinuationBody(txn);
  }
  return Buffer.from(NON_ENTITLING_BODY);
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function handlePayOne(req: IncomingMessage, res: ServerResponse, body: Buffer): void {
  const contentType = (req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  if (contentType !== "application/x-www-form-urlencoded") {
    res.writeHead(415, { "Content-Type": "text/plain", Connection: "close" });
    res.end("unsupported media type\n");
    return;
  }
  const params = new URLSearchParams(body.toString("utf8"));
  const msgIds = params.getAll("msgid");
  if (msgIds.length !== 1 || !/^\d+$/.test(msgIds[0])) {
    res.writeHead(400, { "Content-Type": "text/plain", Connection: "close" });
    res.end("invalid msgid\n");
    return;
  }
  const msgId = Number(msgIds[0]);
  if (!Number.isInteger(msgId) || msgId < 0 || msgId > 0xffff_ffff) {
    res.writeHead(400, { "Content-Type": "text/plain", Connection: "close" });
    res.end("invalid msgid\n");
    return;
  }
  const respBody = buildPayOneBody(msgId);
  res.writeHead(200, {
    "Content-Type": "application/octet-stream",
    "Content-Length": String(respBody.length),
    Connection: "close",
  });
  res.end(respBody);
}

function handlePayOneAsTlv(res: ServerResponse, body: Buffer): void {
  const respBody = buildPayOneAsTlvBody(body);
  res.writeHead(200, {
    "Content-Type": "application/x-tar",
    "Content-Length": String(respBody.length),
    Connection: "close",
  });
  res.end(respBody);
}

export async function startSkymobiPayServer(): Promise<SkymobiPayServer> {
  const requests: SkymobiPayRequest[] = [];
  const server: Server = createServer(async (req, res) => {
    try {
      const body = await readBody(req);
      const urlPath = (req.url ?? "/").split("?")[0];
      requests.push({ method: req.method ?? "GET", path: urlPath, body });

      if (req.method === "POST" && urlPath === "/payOne") {
        handlePayOne(req, res, body);
        return;
      }
      if (req.method === "POST" && urlPath === "/payOneAsTlv") {
        handlePayOneAsTlv(res, body);
        return;
      }
      res.writeHead(404, { "Content-Type": "text/plain", Connection: "close" });
      res.end("not found\n");
    } catch {
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "text/plain", Connection: "close" });
      }
      res.end();
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    requests,
    close: () =>
      new Promise<void>(resolve => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

export function skymobiPayDnsMap(
  server: SkymobiPayServer,
  extraMappings: readonly string[] = [],
): string {
  // 不覆写 10.0.0.172，保留内置 WAP 代理以便 CMWAP 请求转发到本地 rop.skymobiapp.com。
  return [
    `rop.skymobiapp.com->127.0.0.1:${server.port}`,
    "spd.skymobiapp.com->127.0.0.1:9",
    "proxy.51mrp.com->127.0.0.1:9",
    "proxy2.51mrp.com->127.0.0.1:9",
    "help.proxy.51mrp.com->127.0.0.1:9",
    "freeads.51mrp.com->127.0.0.1:9",
    "wap.skmeg.com->127.0.0.1:9",
    ...extraMappings,
  ].join(";");
}
