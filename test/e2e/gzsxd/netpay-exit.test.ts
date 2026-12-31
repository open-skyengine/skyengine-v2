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

/** 歼20斩首行动主菜单画面。 */
function isMainMenu(screen: PpmImage): boolean {
  return screen.pixel(120, 160).toString() === "40,64,120" && screen.uniqueColorCount() > 2000;
}

/** 关卡加载黑底进度条画面（此时不再按右软键，避免误关随后弹出的 netpay.mrp）。 */
function isLoadingScreen(screen: PpmImage): boolean {
  return screen.pixel(120, 160).toString() === "0,0,0"
    && screen.pixel(150, 306).toString() === "248,252,248";
}

/** 关卡加载中切入 netpay.mrp 付费/免费道具提示界面。 */
function isNetpayDialog(screen: PpmImage): boolean {
  return screen.pixel(120, 160).toString() === "104,104,224"
    && screen.pixel(120, 10).toString() === "0,104,208";
}

describe("歼20斩首行动 (gzsxd)", () => {
  let engine: SkyEngineE2e | undefined;
  let ws: SkyEngineWorkspace | undefined;

  afterEach(async () => {
    await engine?.close();
    engine = undefined;
    await ws?.dispose();
    ws = undefined;
  });

  it("触发 netpay.mrp 插件返回后从主菜单退出不报 guest allocation view 重叠错误", async () => {
    ws = await SkyEngineWorkspace.create();
    await mkdir(ws.path("mythroad/app240320"), { recursive: true });
    const mrp = ws.path("mythroad/app240320/gzsxd.mrp");
    await copyFile("test/fixtures/gzsxd.mrp", mrp);

    engine = await SkyEngineE2e.start(mrp, {
      workDir: ws.dir,
      memory: "16M",
      screen: "240x320",
      deviceDate: "host",
      dnsMap: OFFLINE_DNS,
      timeoutMs: 30_000,
    });

    // 等过 logo 到音乐提示页，按左软键进入主菜单。
    await engine.delay(4_500);
    await engine.key("LEFT_SOFT", { holdMs: 80, waitForDraw: false });
    await engine.waitForScreen(isMainMenu, {
      name: "main-menu",
      timeoutMs: 15_000,
      intervalMs: 200,
    });

    // 开始游戏并推进开场剧情，直到关卡加载触发 netpay.mrp（将 game.ext 视图从 0x1c8d8 扩展到 0x1f058）。
    await engine.key("SELECT", { holdMs: 80, waitForDraw: false });
    await engine.delay(800);
    let reachedNetpay = false;
    for (let i = 0; i < 40; i++) {
      const screen = await engine.screen(`advance-${i}`);
      if (isNetpayDialog(screen)) {
        reachedNetpay = true;
        break;
      }
      if (i >= 10 && isLoadingScreen(screen)) {
        break;
      }
      await engine.key(i % 2 === 0 ? "RIGHT_SOFT" : "SELECT", { holdMs: 80, waitForDraw: false });
      await engine.delay(600);
    }
    if (!reachedNetpay) {
      await engine.waitForScreen(isNetpayDialog, {
        name: "netpay-dialog",
        timeoutMs: 40_000,
        intervalMs: 250,
      });
    }

    // 按右软键“返回”恢复 game.ext 并回到主菜单。
    await engine.key("RIGHT_SOFT", { holdMs: 80, waitForDraw: false });
    await engine.waitForScreen(isMainMenu, {
      name: "menu-after-netpay",
      timeoutMs: 15_000,
      intervalMs: 250,
    });

    // 从主菜单选“退出游戏”：释放 game.ext 的 0x17b8 RW/BSS 段时必须正常回收并退出。
    for (let i = 0; i < 6; i++) {
      await engine.key("DOWN", { holdMs: 80, waitForDraw: false });
      await engine.delay(250);
    }
    await engine.key("SELECT", { holdMs: 80, waitForDraw: false });

    expect(await engine.waitForExit(5_000)).toBe(true);
    const stderr = await readFile(engine.stderrPath, "utf8");
    expect(stderr).not.toContain("ABI error");
    expect(stderr).not.toContain("MR fault");
  }, 90_000);
});
