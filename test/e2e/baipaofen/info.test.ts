import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { SkyEngineE2e, SkyEngineWorkspace, type PpmImage } from "../engine-e2e.js";

/** 主界面底部居中的“跑分”软键；信息页的同一位置为空白。 */
function hasBenchmarkKey(screen: PpmImage): boolean {
  for (let y = 296; y < 312; y++) {
    for (let x = 104; x < 136; x++) {
      if (screen.pixel(x, y)[0] < 100) return true;
    }
  }
  return false;
}

/** 正文背景是灰色面板；跑分过程中的随机图形会覆盖标题栏。 */
function hasPanel(screen: PpmImage): boolean {
  return screen.pixel(120, 5).toString() === "64,88,96"
    && screen.pixel(230, 280).toString() === "216,220,216";
}

function isMainPage(screen: PpmImage): boolean {
  return hasPanel(screen) && hasBenchmarkKey(screen);
}

function isInfoPage(screen: PpmImage): boolean {
  return hasPanel(screen) && !hasBenchmarkKey(screen);
}

/** 信息页中一个 8 像素宽字符的点阵。 */
function glyph(screen: PpmImage, x: number, y: number): string {
  let bits = "";
  for (let row = 0; row < 16; row++) {
    for (let column = 0; column < 8; column++) {
      bits += screen.pixel(x + column, y + row)[0] < 100 ? "1" : "0";
    }
  }
  return bits;
}

describe("白跑分 v1.1.5", () => {
  let engine: SkyEngineE2e | undefined;
  let ws: SkyEngineWorkspace | undefined;

  afterEach(async () => {
    await engine?.close();
    engine = undefined;
    await ws?.dispose();
    ws = undefined;
  });

  async function start(): Promise<SkyEngineE2e> {
    ws = await SkyEngineWorkspace.create();
    engine = await SkyEngineE2e.start("test/fixtures/baipaofen.mrp", { workDir: ws.dir });
    await engine.waitForScreen(isMainPage, { name: "main", timeoutMs: 15_000, intervalMs: 100 });
    await engine.delay(300);
    return engine;
  }

  async function openInfo(app: SkyEngineE2e): Promise<PpmImage> {
    await app.key("LEFT_SOFT", { holdMs: 80, waitForDraw: false });
    const info = await app.waitForScreen(isInfoPage, {
      name: "info",
      timeoutMs: 5_000,
      intervalMs: 100,
    });
    await app.delay(300);
    return info;
  }

  async function stopWithoutFault(app: SkyEngineE2e): Promise<void> {
    await app.stop();
    expect(await readFile(app.stderrPath, "utf8")).not.toContain("MR fault");
  }

  it("信息页可以打开、滚动和返回，并显示正确的磁盘容量", async () => {
    const app = await start();
    await openInfo(app);

    for (let press = 0; press < 5; press++) {
      await app.key("DOWN", { holdMs: 80 });
      await app.delay(200);
    }
    // 滚动到底部后，“手机B盘: 128MB/256MB”位于 y=197；64 位除法出错时数值为 0
    const bottom = await app.screen("info-bottom");
    const text = Array.from({ length: 11 }, (_, index) => glyph(bottom, 84 + index * 8, 197));
    expect(text[1]).toBe(text[6]);
    expect(text[3]).toBe(text[9]);
    expect(text[4]).toBe(text[10]);
    expect(new Set(text).size).toBe(8);

    await app.key("RIGHT_SOFT", { holdMs: 80, waitForDraw: false });
    await app.waitForScreen(isMainPage, { name: "back", timeoutMs: 5_000, intervalMs: 100 });
    await app.delay(300);
    await openInfo(app);
    await stopWithoutFault(app);
  });

  it("跑分完成后仍可打开信息页", async () => {
    const app = await start();
    await app.key("ENTER", { holdMs: 80, waitForDraw: false });
    // 综合得分为红色
    await app.waitForScreen(
      (screen) => {
        if (!isMainPage(screen)) return false;
        for (let x = 80; x < 160; x++) {
          const [red, green, blue] = screen.pixel(x, 72);
          if (red > 150 && green < 80 && blue < 80) return true;
        }
        return false;
      },
      { name: "score", timeoutMs: 40_000, intervalMs: 250 },
    );
    await app.delay(300);
    await openInfo(app);
    await stopWithoutFault(app);
  });
});
