import { copyFile, mkdir, readFile } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { SkyEngineE2e, SkyEngineWorkspace, type PpmImage } from "../engine-e2e.js";

const OFFLINE_DNS = [
  "211.155.236.18",
  "freeads.51mrp.com",
  "help.proxy.51mrp.com",
  "proxy.51mrp.com",
  "proxy2.51mrp.com",
  "rop.skymobiapp.com",
  "spd.skymobiapp.com",
  "wap.skmeg.com",
]
  .map((host) => `${host}->127.0.0.1:9`)
  .join(";");

/** 首页：蓝色标题栏和底栏，“内存卡”一行处于选中状态。 */
function isHome(screen: PpmImage): boolean {
  return screen.pixel(120, 5).toString() === "96,180,224"
    && screen.pixel(10, 310).toString() === "64,156,208"
    && screen.pixel(120, 75).toString() === "88,180,216";
}

/** 首页右侧弹出“选择/新建目录/磁盘信息”菜单。 */
function isDiskMenu(screen: PpmImage): boolean {
  return isHome(screen) && screen.pixel(230, 80).toString() === "216,216,216";
}

/** 内存卡文件列表：浅蓝色路径栏，首行文件夹选中。 */
function isFileList(screen: PpmImage): boolean {
  return screen.pixel(120, 35).toString() === "176,232,248"
    && screen.pixel(120, 75).toString() === "112,188,232";
}

/** 子目录列表：浅蓝色路径栏可见。 */
function isSubDirList(screen: PpmImage): boolean {
  return screen.pixel(120, 35).toString() === "176,232,248";
}

/** 冒泡社区完成内存检测进入“我爱冒泡”主界面。 */
function isBubbleLobbyReady(screen: PpmImage): boolean {
  return screen.pixel(120, 10).toString() === "0,156,224"
    && screen.pixel(120, 100).toString() === "192,228,248";
}

describe("RX管理器启动西游记OL", () => {
  let engine: SkyEngineE2e | undefined;
  let ws: SkyEngineWorkspace | undefined;

  afterEach(async () => {
    await engine?.close();
    engine = undefined;
    await ws?.dispose();
    ws = undefined;
  });

  it("冒泡社区内存检测后持续触发事件与定时器不会耗尽 guest heap", async () => {
    ws = await SkyEngineWorkspace.create();
    const mrp = ws.path("mythroad/opglq.mrp");
    await copyFile("test/fixtures/opglq_v4451.mrp", mrp);
    await mkdir(ws.path("mythroad/app240320"), { recursive: true });
    await copyFile("test/fixtures/xyol.mrp", ws.path("mythroad/app240320/xyol.mrp"));

    engine = await SkyEngineE2e.start(mrp, {
      workDir: ws.dir,
      memory: "16M",
      screen: "240x320",
      deviceDate: "host",
      dnsMap: OFFLINE_DNS,
      timeoutMs: 30_000,
    });

    await engine.waitForScreen(isHome, { name: "home", timeoutMs: 15_000, intervalMs: 100 });
    await engine.delay(300);

    await engine.key("SELECT", { holdMs: 80, waitForDraw: false });
    await engine.waitForScreen(isDiskMenu, { name: "disk-menu", timeoutMs: 5_000, intervalMs: 100 });
    await engine.delay(300);

    await engine.key("SELECT", { holdMs: 80, waitForDraw: false });
    await engine.waitForScreen(isFileList, { name: "file-list", timeoutMs: 5_000, intervalMs: 100 });
    await engine.delay(300);

    // 首行是 app240320 目录：SELECT 弹出菜单（首项“打开”），再 SELECT 进入。
    await engine.key("SELECT", { holdMs: 80, waitForDraw: false });
    await engine.delay(400);
    await engine.key("SELECT", { holdMs: 80, waitForDraw: false });
    await engine.waitForScreen(isSubDirList, { name: "in-app240320", timeoutMs: 5_000, intervalMs: 100 });
    await engine.delay(300);

    // 选中第二行 xyol.mrp 后弹出菜单并确认运行。
    await engine.key("DOWN", { holdMs: 80, waitForDraw: false });
    await engine.delay(400);
    await engine.key("SELECT", { holdMs: 80, waitForDraw: false });
    await engine.delay(400);
    await engine.key("SELECT", { holdMs: 80, waitForDraw: false });

    await engine.waitForScreen(isBubbleLobbyReady, {
      name: "bubble-lobby",
      timeoutMs: 30_000,
      intervalMs: 200,
    });

    // 冒泡社区启动后会接管几乎全部 16M guest heap（仅余 ~2KB）。
    // 此前每次事件与定时器回调都会从 guest heap 泄漏 8~24 字节，连续按键后会立即触发
    // guest heap exhausted。
    for (let i = 0; i < 80; i++) {
      await engine.key("DOWN", { holdMs: 20, waitForDraw: false });
      await engine.delay(30);
    }

    await engine.stop();
    const stderr = await readFile(engine.stderrPath, "utf8");
    expect(stderr).not.toContain("MR fault");
    expect(stderr).not.toContain("guest heap exhausted");
  }, 90_000);

  it("2M 内存下打开菜单-关于-菜单渲染字模不会耗尽 guest heap", async () => {
    ws = await SkyEngineWorkspace.create();
    const mrp = ws.path("mythroad/xyol.mrp");
    await copyFile("test/fixtures/xyol.mrp", mrp);

    engine = await SkyEngineE2e.start(mrp, {
      workDir: ws.dir,
      memory: "2M",
      screen: "240x320",
      deviceDate: "host",
      dnsMap: OFFLINE_DNS,
      timeoutMs: 30_000,
    });

    await engine.waitForScreen(isBubbleLobbyReady, {
      name: "bubble-lobby-2m",
      timeoutMs: 20_000,
      intervalMs: 200,
    });

    // 关闭“服务器连接失败，请重试。”弹窗
    await engine.delay(1_500);
    await engine.key("SOFTLEFT", { holdMs: 80, waitForDraw: false });
    await engine.delay(400);

    // 菜单 -> 关于（从首项“登录”向上 2 次）-> 菜单
    await engine.key("SOFTLEFT", { holdMs: 80, waitForDraw: false });
    await engine.delay(400);
    await engine.key("UP", { holdMs: 80, waitForDraw: false });
    await engine.delay(200);
    await engine.key("UP", { holdMs: 80, waitForDraw: false });
    await engine.delay(200);
    await engine.key("SELECT", { holdMs: 80, waitForDraw: false });
    await engine.delay(600);
    await engine.key("SOFTLEFT", { holdMs: 80, waitForDraw: false });
    await engine.delay(600);

    // 确认引擎仍正常响应截屏且无 guest heap exhausted
    await engine.screen();
    await engine.stop();
    const stderr = await readFile(engine.stderrPath, "utf8");
    expect(stderr).not.toContain("MR fault");
    expect(stderr).not.toContain("guest heap exhausted");
  }, 60_000);
});
