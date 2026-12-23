import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { SkyEngineE2e, SkyEngineWorkspace } from "../engine-e2e.js";

// https://github.com/open-skyengine/skyengine-v2/issues/11
describe("cookie 5040 选择接入点后进入主界面", () => {
  let engine: SkyEngineE2e | undefined;
  let ws: SkyEngineWorkspace | undefined;

  afterEach(async () => {
    await engine?.close();
    engine = undefined;
    await ws?.dispose();
    ws = undefined;
  });

  it.each([
    { name: "NET直连", selectWap: false },
    { name: "WAP代理", selectWap: true },
  ])("$name", async ({ selectWap }) => {
    ws = await SkyEngineWorkspace.create();
    engine = await SkyEngineE2e.start("test/fixtures/cookie_v5040.mrp", { workDir: ws.dir });

    // 接入点对话框，默认高亮第一项“NET直连”
    await engine.waitForPixel(100, 250, [248, 200, 24], {
      name: "access-point",
      timeoutMs: 10_000,
      intervalMs: 250,
    });
    if (selectWap) {
      await engine.delay(500);
      await engine.key("DOWN");
      await engine.waitForPixel(100, 272, [248, 200, 24], {
        name: "access-point-wap",
        timeoutMs: 10_000,
        intervalMs: 250,
      });
    }

    // 确认接入点后应用查询平台菜单数据(mr_platEx 106)，修复前在此处闪退
    await engine.delay(500);
    await engine.key("LEFT_SOFT", { waitForDraw: false });
    const home = await engine.waitForPixel(150, 200, [32, 72, 112], {
      name: "home",
      timeoutMs: 10_000,
      intervalMs: 250,
    });
    // “下载管理”图标
    expect(home.pixel(60, 90)).toEqual([216, 124, 8]);

    // 主界面必须继续响应按键：打开菜单，第一项“进入”高亮
    await engine.delay(500);
    await engine.key("LEFT_SOFT");
    await engine.waitForPixel(100, 180, [248, 192, 32], {
      name: "menu",
      timeoutMs: 10_000,
      intervalMs: 250,
    });

    await engine.stop();
    expect(await readFile(engine.stderrPath, "utf8")).not.toContain("MR fault");
  });
});
