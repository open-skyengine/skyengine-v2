import { createServer, type Server, type Socket } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SkyEngineE2e, SkyEngineWorkspace } from "../engine-e2e.js";

const HELLO = Buffer.from("0000040000000000", "hex");
// 服务端应答：会话帧 + 携带六位配对码的帧
const PAIRING_REPLY = Buffer.concat([
  Buffer.from("00008100000000000600820000000000", "hex"),
  Buffer.from("123456", "ascii"),
]);

interface PairingServer {
  readonly port: number;
  readonly sockets: Socket[];
  readonly received: Buffer[];
  closedByClient: number;
  close(): Promise<void>;
}

/** 应答配对码后保持连接且不再发送任何数据。 */
async function startPairingServer(): Promise<PairingServer> {
  const sockets: Socket[] = [];
  const received: Buffer[] = [];
  const server: Server = createServer(socket => {
    const index = sockets.push(socket) - 1;
    received.push(Buffer.alloc(0));
    let replied = false;
    socket.on("data", chunk => {
      received[index] = Buffer.concat([received[index], chunk]);
      if (!replied && received[index].length >= HELLO.length) {
        replied = true;
        socket.write(PAIRING_REPLY);
      }
    });
    socket.on("end", () => { result.closedByClient += 1; });
    socket.on("error", () => {});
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
    throw new Error("pairing server did not expose a TCP port");
  }
  const result: PairingServer = {
    port: address.port,
    sockets,
    received,
    closedByClient: 0,
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
  return result;
}

// https://github.com/open-skyengine/skyengine-flutter/issues/6
describe("小蟀互传 TCP 长连接", () => {
  let engine: SkyEngineE2e | undefined;
  let ws: SkyEngineWorkspace | undefined;
  let server: PairingServer | undefined;

  afterEach(async () => {
    await engine?.close();
    engine = undefined;
    await server?.close();
    server = undefined;
    await ws?.dispose();
    ws = undefined;
  });

  it("空闲时保持连接，服务端关闭后能感知断开", async () => {
    ws = await SkyEngineWorkspace.create();
    server = await startPairingServer();
    const { sockets, received } = server;
    engine = await SkyEngineE2e.start("test/fixtures/fmgr.mrp", {
      workDir: ws.dir,
      dnsMap: `101.200.14.116->127.0.0.1:${server.port}`,
    });

    // 首页“在线互传”卡片
    await engine.waitForPixel(100, 60, [0, 132, 112], {
      name: "home",
      timeoutMs: 10_000,
      intervalMs: 250,
    });
    await engine.delay(500);
    await engine.key("ENTER");
    // 在线互传页的服务地址卡片，默认高亮“开始共享”
    await engine.waitForPixel(100, 60, [16, 48, 80], {
      name: "share",
      timeoutMs: 10_000,
      intervalMs: 250,
    });
    await engine.delay(500);
    await engine.key("ENTER", { waitForDraw: false });

    await vi.waitFor(() => {
      expect(received[0]).toEqual(HELLO);
    }, { timeout: 10_000, interval: 100 });

    // 没有数据可收不等于断开：修复前应用在收到配对码后立即关闭连接
    await engine.delay(6_000);
    expect(server.closedByClient).toBe(0);
    expect(sockets).toHaveLength(1);
    expect(received[0]).toEqual(HELLO);
    const pairing = await engine.screen("pairing");
    // 配对码方格，断开后此处变为“开始共享”按钮
    expect(pairing.pixel(100, 130)).toEqual([248, 252, 248]);

    // 服务端主动关闭后，应用必须感知并关闭自己一侧的连接
    sockets[0].end();
    await vi.waitFor(() => {
      expect(server!.closedByClient).toBe(1);
    }, { timeout: 10_000, interval: 100 });
  });
});
