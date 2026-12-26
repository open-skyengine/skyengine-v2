import fs from "fs";
import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { SkyEngineE2e, SkyEngineWorkspace } from "../engine-e2e.js";

// cookie 5040 启动时若检测到 mythroad/plugin240320/cookie.mrp，会由内层 game.ext
// 提交 restart 请求并切换到插件包；外层 loader 随后会刷新生命周期 callback 名称。
// 宿主必须在调度边界按 restart pending 状态与目标包/入口处理请求，否则应用停在
// 初始化阶段，drawCount 始终为 0。
describe("cookie 5040 检测到 plugin240320 插件后重启进入插件应用", () => {
  let engine: SkyEngineE2e | undefined;
  let ws: SkyEngineWorkspace | undefined;

  afterEach(async () => {
    await engine?.close();
    engine = undefined;
    await ws?.dispose();
    ws = undefined;
  });

  it("重启后进入主界面并能响应按键", async () => {
    ws = await SkyEngineWorkspace.create();
    fs.mkdirSync(ws.path("mythroad/plugin240320"), { recursive: true });
    fs.copyFileSync(
      "test/fixtures/plugins/cookie-plugin240320.mrp",
      ws.path("mythroad/plugin240320/cookie.mrp"),
    );
    engine = await SkyEngineE2e.start("test/fixtures/cookie_v5040.mrp", { workDir: ws.dir });

    // 插件包(v6110)启动后直接进入主界面；未处理 restart 时主包会停在接入点对话框。
    await engine.waitForPixel(75, 276, [32, 72, 112], {
      name: "plugin-home",
      timeoutMs: 10_000,
      intervalMs: 250,
    });

    await engine.delay(500);
    await engine.key("LEFT_SOFT", 1_000, 250);
    await engine.waitForPixel(94, 166, [248, 192, 32], {
      name: "plugin-menu",
      timeoutMs: 10_000,
      intervalMs: 250,
    });

    await engine.stop();
    expect(await readFile(engine.stderrPath, "utf8")).not.toContain("MR fault");
  });

  it("游戏中心切换 tab 不被网络接收阻塞", async () => {
    ws = await SkyEngineWorkspace.create();
    fs.mkdirSync(ws.path("mythroad/plugin240320"), { recursive: true });
    fs.copyFileSync(
      "test/fixtures/plugins/cookie-plugin240320.mrp",
      ws.path("mythroad/plugin240320/cookie.mrp"),
    );
    engine = await SkyEngineE2e.start("test/fixtures/cookie_v5040.mrp", { workDir: ws.dir });

    await engine.waitForPixel(75, 276, [32, 72, 112], {
      name: "plugin-home",
      timeoutMs: 10_000,
      intervalMs: 250,
    });
    await engine.delay(500);
    await engine.key("LEFT_SOFT", 1_000, 250);
    await engine.waitForPixel(94, 166, [248, 192, 32], {
      name: "plugin-menu",
      timeoutMs: 10_000,
      intervalMs: 250,
    });
    await engine.delay(300);
    await engine.key("LEFT_SOFT", 2_000, 250);
    await engine.delay(1_500);

    // 游戏中心每次切换 tab 都会通过内部 WAP 代理请求 applist2 服务器；接收
    // 不得同步空等响应，否则运行时线程停摆数秒，界面明显卡顿。
    for (const key of ["RIGHT", "LEFT", "RIGHT", "LEFT"] as const) {
      const started = Date.now();
      await engine.key(key, 10_000, 100);
      const latency = Date.now() - started;
      expect(latency, `${key} tab switch latency`).toBeLessThan(1_000);
      await engine.delay(200);
    }

    await engine.stop();
    expect(await readFile(engine.stderrPath, "utf8")).not.toContain("MR fault");
  });
});
