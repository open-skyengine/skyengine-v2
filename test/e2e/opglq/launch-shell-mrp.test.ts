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

/** 目标应用（经 shell.mr -> loadfile("start.mr") 启动）进入登录界面。 */
function isLaunchedAppReady(screen: PpmImage): boolean {
  return screen.pixel(89, 266).toString() === "32,160,224";
}

describe("RX管理器 v4451", () => {
  let engine: SkyEngineE2e | undefined;
  let ws: SkyEngineWorkspace | undefined;

  afterEach(async () => {
    await engine?.close();
    engine = undefined;
    await ws?.dispose();
    ws = undefined;
  });

  it("启动带 shell.mr 包装入口的 MRP 时能通过 loadfile 加载 start.mr", async () => {
    ws = await SkyEngineWorkspace.create();
    const mrp = ws.path("mythroad/opglq.mrp");
    await copyFile("test/fixtures/opglq_v4451.mrp", mrp);
    await mkdir(ws.path("mythroad/app240320"), { recursive: true });
    await copyFile("test/fixtures/gwyaz.mrp", ws.path("mythroad/app240320/gwyaz.mrp"));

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

    // 目录内首行是 cfg，第二行是 gwyaz.mrp；选中后弹出菜单并确认运行。
    await engine.key("DOWN", { holdMs: 80, waitForDraw: false });
    await engine.delay(400);
    await engine.key("SELECT", { holdMs: 80, waitForDraw: false });
    await engine.delay(400);
    await engine.key("SELECT", { holdMs: 80, waitForDraw: false });

    await engine.waitForScreen(isLaunchedAppReady, {
      name: "launched-app",
      timeoutMs: 20_000,
      intervalMs: 200,
    });

    await engine.stop();
    expect(await readFile(engine.stderrPath, "utf8")).not.toContain("MR fault");
  }, 60_000);
});
