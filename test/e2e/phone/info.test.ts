import { readFile } from "node:fs/promises";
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

/** 蓝色标题栏和软键栏之间是白色正文区。 */
function hasFrame(screen: PpmImage): boolean {
  return screen.pixel(120, 5).toString() === "8,120,240"
    && screen.pixel(120, 310).toString() === "8,120,240"
    && screen.pixel(200, 200).toString() === "248,252,248";
}

const isText = ([red, , blue]: readonly [number, number, number]) => red < 100 && blue < 100;
const isBarText = ([red]: readonly [number, number, number]) => red > 200;

/** 信息页左侧逐行列出“平台:MTK”等条目，左软键为“扩展内存”。 */
function isInfoPage(screen: PpmImage): boolean {
  return hasFrame(screen)
    && countPixels(screen, { x: 0, y: 20, width: 60, height: 40 }, isText) > 200
    && countPixels(screen, { x: 0, y: 302, width: 50, height: 16 }, isBarText) > 100;
}

/** 扩展内存页只在屏幕中央显示一行结果，左软键为空。 */
function isExtendedMemoryPage(screen: PpmImage): boolean {
  return hasFrame(screen)
    && countPixels(screen, { x: 0, y: 20, width: 60, height: 40 }, isText) === 0
    && countPixels(screen, { x: 60, y: 155, width: 120, height: 25 }, isText) > 200
    && countPixels(screen, { x: 0, y: 302, width: 50, height: 16 }, isBarText) === 0;
}

describe("手机信息 v1000", () => {
  let engine: SkyEngineE2e | undefined;
  let ws: SkyEngineWorkspace | undefined;

  afterEach(async () => {
    await engine?.close();
    engine = undefined;
    await ws?.dispose();
    ws = undefined;
  });

  it("2M 内存下启动显示信息页，并可进入扩展内存页和返回", async () => {
    ws = await SkyEngineWorkspace.create();
    // 加载 cfunction.ext 后执行 MCR p15 使指令缓存失效
    engine = await SkyEngineE2e.start("test/fixtures/phone_v1000.mrp", {
      workDir: ws.dir,
      memory: "2M",
    });
    await engine.waitForScreen(isInfoPage, { name: "info", timeoutMs: 15_000, intervalMs: 100 });
    await engine.delay(300);

    await engine.key("LEFT_SOFT", { holdMs: 80, waitForDraw: false });
    await engine.waitForScreen(isExtendedMemoryPage, {
      name: "extended-memory",
      timeoutMs: 5_000,
      intervalMs: 100,
    });
    await engine.delay(300);

    await engine.key("RIGHT_SOFT", { holdMs: 80, waitForDraw: false });
    await engine.waitForScreen(isInfoPage, { name: "back", timeoutMs: 5_000, intervalMs: 100 });
    await engine.delay(300);

    await engine.stop();
    expect(await readFile(engine.stderrPath, "utf8")).not.toContain("MR fault");
  });
});
