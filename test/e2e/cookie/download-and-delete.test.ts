import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SkyEngineE2e, SkyEngineWorkspace, type PpmImage } from "../engine-e2e.js";

const APPLIST2_MAGIC = Buffer.from([0x8a, 0xed, 0x9c, 0xf3, 0x7e, 0x32, 0xb9, 0x00]);
const APPLIST2_CMD_DOWNLOAD_REQ = 102010;
const APPLIST2_CMD_DOWNLOAD_RESP = 202010;
const JINGWU_APP_ID = 0x0004_d28f;

interface LocalApplist2Server {
  readonly port: number;
  readonly downloadRequests: number[];
  close(): Promise<void>;
}

function uint16BE(value: number): Buffer {
  const buf = Buffer.alloc(2);
  buf.writeUInt16BE(value);
  return buf;
}

function uint32BE(value: number): Buffer {
  const buf = Buffer.alloc(4);
  buf.writeUInt32BE(value >>> 0);
  return buf;
}

function buildDownloadResponse(appId: number, fileName: string, mrpBytes: Buffer): Buffer {
  const nameBuf = Buffer.from(`${fileName}\0`, "ascii");
  const payload = Buffer.concat([
    // State 0: response status 200 + empty message.
    uint32BE(200),
    Buffer.from([0]),
    // State 1: empty path prefix + 1 item.
    Buffer.from([0]),
    uint16BE(1),
    // State 2: item metadata (type=2 MRP, version=0, appId, reserved=0, itemStatus=200).
    Buffer.from([0, 0, 0, 2]),
    uint32BE(0),
    uint32BE(appId),
    uint32BE(0),
    uint32BE(200),
    nameBuf,
    nameBuf,
    uint32BE(mrpBytes.length),
    Buffer.from([0]),
    // State 3..5: 1 file chunk carrying the full MRP payload.
    uint16BE(1),
    uint32BE(mrpBytes.length),
    mrpBytes,
  ]);
  const totalLen = 44 + payload.length;
  const header = Buffer.concat([
    APPLIST2_MAGIC,
    uint32BE((1 << 24) | totalLen),
    // src=300 (server), dst=100 (cookie download module).
    uint16BE(0x012c),
    uint16BE(0x0064),
    Buffer.alloc(20),
    uint32BE(APPLIST2_CMD_DOWNLOAD_RESP),
    uint32BE(payload.length),
  ]);
  const body = Buffer.concat([header, payload]);
  const httpHead = Buffer.from(
    `HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: ${body.length}\r\nConnection: Keep-Alive\r\n\r\n`,
    "ascii",
  );
  return Buffer.concat([httpHead, body]);
}

async function startApplist2DownloadServer(
  appId: number,
  fileName: string,
  mrpBytes: Buffer,
): Promise<LocalApplist2Server> {
  const downloadRequests: number[] = [];
  const sockets = new Set<Socket>();
  const server: Server = createServer(socket => {
    sockets.add(socket);
    let buffered = Buffer.alloc(0);
    socket.on("data", chunk => {
      buffered = Buffer.concat([buffered, chunk]);
      while (true) {
        const headerEnd = buffered.indexOf("\r\n\r\n");
        if (headerEnd < 0) return;
        const headers = buffered.subarray(0, headerEnd).toString("latin1");
        const contentLength = /^Content-Length:\s*(\d+)$/im.exec(headers);
        if (!contentLength) {
          socket.destroy();
          return;
        }
        const bodyStart = headerEnd + 4;
        const bodyLen = Number(contentLength[1]);
        if (buffered.length < bodyStart + bodyLen) return;
        const body = buffered.subarray(bodyStart, bodyStart + bodyLen);
        buffered = buffered.subarray(bodyStart + bodyLen);
        if (body.length >= 40) {
          const cmdId = body.readUInt32BE(36);
          if (cmdId === APPLIST2_CMD_DOWNLOAD_REQ) {
            downloadRequests.push(cmdId);
            socket.write(buildDownloadResponse(appId, fileName, mrpBytes));
          }
        }
      }
    });
    socket.on("error", () => {});
    socket.on("close", () => sockets.delete(socket));
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("applist2 server did not expose a TCP port");
  }

  return {
    port: address.port,
    downloadRequests,
    async close() {
      for (const socket of sockets) socket.destroy();
      if (!server.listening) return;
      await new Promise<void>((resolve, reject) => {
        server.close(error => (error ? reject(error) : resolve()));
      });
    },
  };
}

function hasRightSoftkeyText(screen: PpmImage): boolean {
  for (let y = 300; y <= 316; y += 1) {
    for (let x = 198; x <= 232; x += 2) {
      const [r, g, b] = screen.pixel(x, y);
      if (r > 200 && g > 200 && b > 200) return true;
    }
  }
  return false;
}

function isDownloadCompleteDialog(screen: PpmImage): boolean {
  // “应用已经下载成功，是否启动？”提示框带右软键“取消”，可与“已添加到下载队列中”区分。
  return screen.pixel(120, 250).toString() === "8,84,208"
    && screen.pixel(120, 280).toString() === "232,240,248"
    && hasRightSoftkeyText(screen);
}

describe("冒泡 v6110 下载与删除应用", () => {
  let engine: SkyEngineE2e | undefined;
  let ws: SkyEngineWorkspace | undefined;
  let server: LocalApplist2Server | undefined;

  afterEach(async () => {
    await engine?.close();
    engine = undefined;
    await server?.close();
    server = undefined;
    await ws?.dispose();
    ws = undefined;
  });

  it("下载安装触发 mr_platEx(0x000b0001) 且删除应用触发 mr_platEx(0x000b0002) 均不崩溃", async () => {
    const mrpBytes = Buffer.from(readFileSync("test/fixtures/white.mrp"));
    // 让下载包的 MRP 头 appid 与“精武风云”条目匹配，确保进入“我的 -> 已下载”可正常管理与删除。
    mrpBytes[0x4c] |= 1;
    mrpBytes.writeUInt32BE(JINGWU_APP_ID, 0xc0);

    server = await startApplist2DownloadServer(JINGWU_APP_ID, "white.mrp", mrpBytes);
    ws = await SkyEngineWorkspace.create();
    const dnsMap = [
      "applist2.sky-mobi.net",
      "211.155.236.18",
      "10.0.0.172",
      "spd.skymobiapp.com",
      "rop.skymobiapp.com",
      "app.51mrp.com",
    ]
      .map(host => `${host}->127.0.0.1:${server!.port}`)
      .join(";");

    engine = await SkyEngineE2e.start("test/fixtures/cookie_v6110.mrp", {
      workDir: ws.dir,
      memory: "2M",
      dnsMap,
    });

    // 主界面就绪后进入“游戏中心”。
    await engine.waitForPixel(75, 276, [32, 72, 112], {
      name: "home",
      timeoutMs: 10_000,
      intervalMs: 250,
    });
    await engine.delay(300);
    await engine.key("SELECT", 2_000, 200);
    await engine.waitForPixel(140, 80, [248, 232, 160], {
      name: "game-center",
      timeoutMs: 10_000,
      intervalMs: 200,
    });

    // 打开首项“精武风云”菜单并选择“1 下载”。
    await engine.delay(300);
    await engine.key("LEFT_SOFT", 2_000, 200);
    await engine.waitForPixel(40, 145, [248, 192, 32], {
      name: "download-menu",
      timeoutMs: 5_000,
      intervalMs: 150,
    });
    await engine.delay(300);
    await engine.key("LEFT_SOFT", 2_000, 200);

    // 等待本地 mock 服务器应答并完成落盘；此前此处会在 mr_platEx(0x000b0001) 崩溃退出。
    const downloadedPath = ws.path("mythroad/app240320/white.mrp");
    await vi.waitFor(() => {
      expect(server!.downloadRequests.length).toBeGreaterThanOrEqual(1);
      expect(existsSync(downloadedPath)).toBe(true);
    }, { timeout: 15_000, intervalMs: 200 });

    // 等待“应用已经下载成功，是否启动？”提示弹出并取消启动。
    await engine.waitForScreen(isDownloadCompleteDialog, {
      name: "download-complete-dialog",
      timeoutMs: 5_000,
      intervalMs: 150,
    });
    await engine.delay(300);
    await engine.key("RIGHT_SOFT", 2_000, 200);

    // 切换到“我的”标签，选中已下载项并执行“3 删除应用”以覆盖 mr_platEx(0x000b0002)。
    await engine.delay(300);
    await engine.key("LEFT", 2_000, 200);
    await engine.waitForScreen(
      screen => screen.pixel(205, 45).toString() === "0,176,240"
        && screen.pixel(140, 144).toString() === "248,200,24",
      { name: "my-downloaded-selected", timeoutMs: 5_000, intervalMs: 150 },
    );

    await engine.delay(300);
    await engine.key("LEFT_SOFT", 2_000, 200);
    await engine.waitForPixel(40, 145, [248, 192, 32], {
      name: "my-item-menu",
      timeoutMs: 5_000,
      intervalMs: 150,
    });
    await engine.delay(250);
    await engine.key("DOWN", 1_000, 150);
    await engine.delay(250);
    await engine.key("DOWN", 1_000, 150);
    await engine.waitForPixel(40, 200, [248, 192, 32], {
      name: "my-item-delete-selected",
      timeoutMs: 5_000,
      intervalMs: 150,
    });
    await engine.delay(250);
    await engine.key("LEFT_SOFT", 2_000, 200);
    await engine.delay(400);
    // 确认删除。
    await engine.key("LEFT_SOFT", 2_000, 200);

    await vi.waitFor(() => {
      expect(existsSync(downloadedPath)).toBe(false);
    }, { timeout: 10_000, intervalMs: 200 });

    await engine.stop();
    const stderr = await readFile(engine.stderrPath, "utf8");
    expect(stderr).not.toContain("MR fault");
  }, 60_000);
});
