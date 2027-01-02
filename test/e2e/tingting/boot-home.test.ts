import { copyFile } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { SkyEngineE2e, SkyEngineWorkspace, type PpmImage } from "../engine-e2e.js";

/** 主界面：灰白顶部提示栏 + 深青标签栏（音乐列表/电子书/听听世界）+ 白色内容区 + 深青底栏。 */
function isHomeScreenVisible(screen: PpmImage): boolean {
  const [tr, tg, tb] = screen.pixel(10, 55);
  if (tr > 50 || tg < 55 || tg > 85 || tb < 75 || tb > 105) return false;

  const [cr, cg, cb] = screen.pixel(120, 150);
  if (cr < 240 || cg < 245 || cb < 240) return false;

  const [br, bg, bb] = screen.pixel(120, 310);
  if (br > 50 || bg < 50 || bg > 80 || bb < 75 || bb > 105) return false;

  return true;
}

describe("听听音阅 v2104", () => {
  let engine: SkyEngineE2e | undefined;
  let ws: SkyEngineWorkspace | undefined;

  afterEach(async () => {
    await engine?.close();
    engine = undefined;
    await ws?.dispose();
    ws = undefined;
  });

  it("在 2M 内存与 240x320 分辨率下正常启动进入主界面并响应选项菜单交互", async () => {
    ws = await SkyEngineWorkspace.create();
    const mrp = ws.path("mythroad/听听音阅_v2104.mrp");
    await copyFile("test/fixtures/tingting_v2104.mrp", mrp);

    engine = await SkyEngineE2e.start(mrp, {
      workDir: ws.dir,
      memory: "2M",
      screen: "240x320",
      deviceDate: "host",
      timeoutMs: 30_000,
    });

    const home = await engine.waitForScreen(isHomeScreenVisible, {
      name: "tingting-home",
      timeoutMs: 10_000,
      intervalMs: 100,
    });
    // 初始选中“音乐列表”标签，其下方存在亮色指示条
    expect(home.pixel(40, 65)[0]).toBeGreaterThan(200);

    // 按右软键打开“选项”菜单，再按右软键返回主界面，确认交互正常且不崩溃
    await engine.key("SOFTRIGHT");
    const menu = await engine.waitForScreen(
      (screen) => screen.pixel(180, 260).toString() !== home.pixel(180, 260).toString(),
      {
        name: "tingting-options-menu",
        timeoutMs: 5_000,
        intervalMs: 100,
      },
    );
    expect(menu.pixel(180, 260).toString()).not.toBe(home.pixel(180, 260).toString());

    await engine.key("SOFTRIGHT");
    await engine.waitForScreen(isHomeScreenVisible, {
      name: "tingting-home-restored",
      timeoutMs: 5_000,
      intervalMs: 100,
    });

    // 重新打开“选项”菜单，点击左下角“退出”并按左软键确认退出；
    // 未播放歌曲时全局播放器类型为默认 0（MIDI），退出流程会依次调用
    // mr_platEx(2070) / mr_platEx(2080)，随后进入退出推广弹窗；按右软键“取消”正常退出。
    await engine.key("SOFTRIGHT");
    await engine.waitForScreen(
      (screen) => screen.pixel(180, 260).toString() !== home.pixel(180, 260).toString(),
      {
        name: "tingting-options-menu-exit",
        timeoutMs: 5_000,
        intervalMs: 100,
      },
    );
    await engine.click(40, 275);
    await engine.delay(200);
    await engine.key("SOFTLEFT");
    // 确认退出后进入浅蓝底栏的退出推广弹窗，而非在 2070/2080 处崩溃退出
    await engine.waitForScreen(
      (screen) => {
        const [r, g, b] = screen.pixel(120, 310);
        return r < 40 && g > 100 && b > 170;
      },
      {
        name: "tingting-exit-promo",
        timeoutMs: 5_000,
        intervalMs: 100,
      },
    );
    await engine.key("SOFTRIGHT", { waitForDraw: false });
    expect(await engine.waitForExit(5_000)).toBe(true);
  });
});
