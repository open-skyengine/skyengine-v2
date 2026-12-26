import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { SkyEngineE2e, SkyEngineWorkspace, type PpmImage } from "../engine-e2e.js";

/** 首页：浅蓝标题栏和底栏之间是白色任务列表区。 */
function isHome(screen: PpmImage): boolean {
  return screen.pixel(120, 5).toString() === "152,200,240"
    && screen.pixel(120, 150).toString() === "248,252,248"
    && screen.pixel(120, 315).toString() === "72,156,216";
}

describe("xDown 下载器 v1200", () => {
  let engine: SkyEngineE2e | undefined;
  let ws: SkyEngineWorkspace | undefined;

  afterEach(async () => {
    await engine?.close();
    engine = undefined;
    await ws?.dispose();
    ws = undefined;
  });

  it("2M 内存下启动并显示下载列表首页", async () => {
    ws = await SkyEngineWorkspace.create();
    // 启动时 game.ext 先调用 mr_plat 1002 设置 socket 超时
    engine = await SkyEngineE2e.start("test/fixtures/xdown_v1200.mrp", {
      workDir: ws.dir,
      memory: "2M",
    });
    await engine.waitForScreen(isHome, { name: "home", timeoutMs: 15_000, intervalMs: 100 });
    await engine.delay(300);
    await engine.stop();

    expect(await readFile(engine.stderrPath, "utf8")).not.toContain("MR fault");
  });
});
