import { copyFile, readFile } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { SkyEngineE2e, SkyEngineWorkspace, type PpmImage } from "../engine-e2e.js";

function countPixels(
  screen: PpmImage,
  rect: { x: number; y: number; width: number; height: number },
  predicate: (pixel: readonly [number, number, number]) => boolean,
): number {
  let count = 0;
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      if (predicate(screen.pixel(x, y))) count++;
    }
  }
  return count;
}

const isWhiteText = (pixel: readonly [number, number, number]) => pixel.toString() === "248,252,248";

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

/** 选中第 6 项 6110cookie.inf，第二行右侧以 "%.2f%s" 显示文件大小 "52.00B"。 */
function isCookieSelected(screen: PpmImage): boolean {
  return screen.pixel(120, 35).toString() === "176,232,248"
    && screen.pixel(120, 230).toString() === "112,188,232"
    && countPixels(screen, { x: 190, y: 222, width: 48, height: 20 }, isWhiteText) > 50;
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

  it("2M 内存下进入内存卡并选中文件时显示文件大小", async () => {
    ws = await SkyEngineWorkspace.create();
    const mrp = ws.path("mythroad/opglq.mrp");
    await copyFile("test/fixtures/opglq_v4451.mrp", mrp);
    engine = await SkyEngineE2e.start(mrp, { workDir: ws.dir, memory: "2M" });
    await engine.waitForScreen(isHome, { name: "home", timeoutMs: 15_000, intervalMs: 100 });
    await engine.delay(300);

    await engine.key("SELECT", { holdMs: 80, waitForDraw: false });
    await engine.waitForScreen(isDiskMenu, { name: "disk-menu", timeoutMs: 5_000, intervalMs: 100 });
    await engine.delay(300);

    await engine.key("SELECT", { holdMs: 80, waitForDraw: false });
    await engine.waitForScreen(isFileList, { name: "file-list", timeoutMs: 5_000, intervalMs: 100 });
    await engine.delay(300);

    // 目录项依次为 app240320、plugins、RX、system、screenshut、6110cookie.inf…
    for (let i = 0; i < 5; i++) {
      await engine.key("DOWN", { holdMs: 80, waitForDraw: false });
      await engine.delay(400);
    }
    await engine.waitForScreen(isCookieSelected, { name: "cookie", timeoutMs: 5_000, intervalMs: 100 });
    await engine.delay(300);

    await engine.stop();
    expect(await readFile(engine.stderrPath, "utf8")).not.toContain("MR fault");
  });
});
