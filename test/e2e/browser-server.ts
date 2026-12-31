import fs from "node:fs";
import type { PpmImage } from "./engine-e2e.js";
import {
  buildSimpleDownloadReply,
  simpleDownloadRequestAppId,
  startLocalHttpServer,
  type LocalHttpReply,
} from "./simple-download-server.js";

/** 冒泡浏览器的下载资源，键为 simpleDownload 请求中的 appId。 */
const BROWSER_RESOURCES = new Map([
  [0x75304, "test/fixtures/plugins/embrw.mrp"],
  [0xaae6f, "test/fixtures/browser/vercfg.bin"],
  [0x7531b, "test/fixtures/plugins/brwshell.mrp"],
  [0x7531a, "test/fixtures/plugins/brwgui.mrp"],
  [0x75317, "test/fixtures/plugins/brwmain.mrp"],
  [0x75315, "test/fixtures/plugins/brwcore.mrp"],
]);

const PAGE2_MAGIC = 0x8aed9cf3;
const PAGE2_FIXED_HEADER_LENGTH = 17;
const PAGE2_PATH_FIELD = 1;
const PAGE2_HOST_FIELD = 2;
const PAGE2_TYPE_FIELD = 7;
const PAGE2_WEB_PAGE_FIELD = 33;
const PAGE2_SKY_PAGE_TYPE = 0x0641;
const PAGE_TITLE = "SkyEngine E2E";
const PAGE_TEXT = "Local page loaded";

/** 浏览器首次启动依次请求的资源。 */
export const BROWSER_DOWNLOADS = [
  "embrw.mrp",
  "vercfg.bin",
  "brwshell.mrp",
  "brwgui.mrp",
  "brwmain.mrp",
  "brwcore.mrp",
];

export interface BrowserServer {
  readonly port: number;
  /** 已应答的资源文件名，按请求顺序排列。 */
  readonly downloads: string[];
  /** 已应答的页面 URL，按请求顺序排列。 */
  readonly pages: string[];
  close(): Promise<void>;
}

function uint16(value: number): Buffer {
  const result = Buffer.alloc(2);
  result.writeUInt16BE(value);
  return result;
}

function uint32(value: number): Buffer {
  const result = Buffer.alloc(4);
  result.writeUInt32BE(value);
  return result;
}

function lengthPrefixed(value: Buffer): Buffer {
  return Buffer.concat([uint16(value.length), value]);
}

function page2Field(tag: number, value: Buffer): Buffer {
  return Buffer.concat([uint16(tag), lengthPrefixed(value)]);
}

function parsePageUrl(request: Buffer): string {
  const body = request.subarray(request.indexOf("\r\n\r\n") + 4);
  if (body.readUInt32BE(0) !== PAGE2_MAGIC) throw new Error("page2 request has an invalid magic");
  const fields = new Map<number, string>();
  for (let offset = PAGE2_FIXED_HEADER_LENGTH; offset < body.length;) {
    const tag = body.readUInt16BE(offset);
    const length = body.readUInt16BE(offset + 2);
    offset += 4;
    fields.set(tag, body.toString("latin1", offset, offset + length));
    offset += length;
  }
  const host = fields.get(PAGE2_HOST_FIELD);
  const path = fields.get(PAGE2_PATH_FIELD);
  if (!host || !path) throw new Error("page2 request has no host or path");
  return `http://${host}${path}`;
}

/** 生成只含一段文本的页面；text-page-layout.bin 是与文本内容无关的样式和排版数据。 */
function buildTextPageReply(url: string): LocalHttpReply {
  const text = Buffer.from(PAGE_TEXT, "utf16le").swap16();
  const strings = Buffer.concat([
    lengthPrefixed(Buffer.from(url, "latin1")),
    lengthPrefixed(Buffer.from(PAGE_TITLE, "ascii")),
    lengthPrefixed(text),
  ]);
  const page = Buffer.concat([
    Buffer.from("020201000402", "hex"),
    uint32(strings.length + 4),
    strings,
    fs.readFileSync("test/fixtures/browser/text-page-layout.bin"),
  ]);
  const fields = [
    page2Field(PAGE2_TYPE_FIELD, uint16(PAGE2_SKY_PAGE_TYPE)),
    page2Field(PAGE2_WEB_PAGE_FIELD, Buffer.from([3])),
  ];
  const headerLength = PAGE2_FIXED_HEADER_LENGTH
    + fields.reduce((length, field) => length + field.length, 0);
  const body = Buffer.concat([
    uint32(PAGE2_MAGIC),
    uint16(1), // 封包版本
    uint16(headerLength),
    uint16(0), // 响应码
    uint16(200),
    uint32(page.length),
    Buffer.from([fields.length]),
    ...fields,
    page,
  ]);
  return { contentType: "application/octet-stream", body };
}

/** 本地提供浏览器插件、组件和首页，避免用例依赖外网服务器。 */
export async function startBrowserServer(): Promise<BrowserServer> {
  const downloads: string[] = [];
  const pages: string[] = [];
  const server = await startLocalHttpServer(request => {
    const requestLine = request.toString("latin1", 0, request.indexOf("\r\n"));
    if (requestLine.startsWith("POST /simpleDownload ")) {
      const appId = simpleDownloadRequestAppId(request);
      const file = BROWSER_RESOURCES.get(appId);
      if (!file) throw new Error(`unexpected simpleDownload appId ${appId}`);
      const reply = buildSimpleDownloadReply(request, fs.readFileSync(file));
      downloads.push(file.slice(file.lastIndexOf("/") + 1));
      return reply;
    }
    if (requestLine.startsWith("POST /page2 ")) {
      const url = parsePageUrl(request);
      const reply = buildTextPageReply(url);
      pages.push(url);
      return reply;
    }
    throw new Error(`unexpected request ${requestLine}`);
  });
  return { port: server.port, downloads, pages, close: () => server.close() };
}

/** 首页正文 PAGE_TEXT 的首尾字符均已绘出；加载中和网络错误页在这些位置没有文字。 */
export function isBrowserPageLoaded(screen: PpmImage): boolean {
  return screen.pixel(120, 232).toString() === "248,252,248"
    && screen.pixel(58, 309).toString() === "80,148,216"
    && screen.pixel(9, 38).toString() === "0,0,0"
    && screen.pixel(142, 38).toString() === "0,0,0";
}

export function browserDnsMap(server: BrowserServer): string {
  return [
    "10.0.0.172",
    "rop.skymobiapp.com",
    "spd.skymobiapp.com",
    "proxy.51mrp.com",
    "proxy2.51mrp.com",
  ].map(host => `${host}->127.0.0.1:${server.port}`).join(";");
}
