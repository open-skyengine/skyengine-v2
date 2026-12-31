import { copyFile, readFile } from "node:fs/promises";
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

/** “我爱冒泡”主界面的“服务器连接失败”弹窗已关闭，图标区可见。 */
function isLobby(screen: PpmImage): boolean {
  return screen.pixel(200, 12).toString() === "0,156,224"
    && screen.pixel(120, 100).toString() === "192,228,248"
    && screen.pixel(234, 250).toString() === "192,228,248";
}

/** 主菜单弹出且“关于”处于选中状态。 */
function isAboutSelected(screen: PpmImage): boolean {
  return screen.pixel(80, 232).toString() === "32,160,224"
    && screen.pixel(80, 260).toString() === "0,100,192";
}

/** “关于”页面，左下角没有弹出菜单。 */
function isAbout(screen: PpmImage): boolean {
  return screen.pixel(120, 75).toString() === "232,244,248"
    && screen.pixel(234, 100).toString() === "144,240,248"
    && screen.pixel(80, 232).toString() === "232,244,248"
    && screen.pixel(80, 260).toString() === "232,244,248";
}

/** “关于”页面弹出菜单，首项“联系客服”处于选中状态。 */
function isContactSelected(screen: PpmImage): boolean {
  return screen.pixel(120, 75).toString() === "232,244,248"
    && screen.pixel(80, 232).toString() === "0,96,200"
    && screen.pixel(80, 260).toString() === "32,160,224";
}

describe("西游记OL", () => {
  let engine: SkyEngineE2e | undefined;
  let ws: SkyEngineWorkspace | undefined;

  afterEach(async () => {
    await engine?.close();
    engine = undefined;
    await ws?.dispose();
    ws = undefined;
  });

  it("关于页面选择联系客服后返回页面并可再次打开菜单", async () => {
    ws = await SkyEngineWorkspace.create();
    const mrp = ws.path("mythroad/xyol.mrp");
    await copyFile("test/fixtures/xyol.mrp", mrp);
    engine = await SkyEngineE2e.start(mrp, { workDir: ws.dir, dnsMap: OFFLINE_DNS });

    // 离线启动会弹出“服务器连接失败，请重试。”，关闭后进入主界面。
    await engine.waitForScreen(
      screen => screen.pixel(200, 12).toString() === "0,156,224"
        && screen.pixel(120, 100).toString() === "192,228,248",
      { name: "bubble-lobby", timeoutMs: 30_000, intervalMs: 200 },
    );
    await engine.delay(1_500);
    await engine.key("SOFTLEFT", { waitForDraw: false });
    await engine.waitForScreen(isLobby, { name: "lobby", timeoutMs: 5_000, intervalMs: 100 });

    // 从首项“登录”向上两次选中“关于”。
    await engine.key("SOFTLEFT");
    await engine.delay(400);
    await engine.key("UP");
    await engine.delay(200);
    await engine.key("UP");
    await engine.waitForScreen(isAboutSelected, {
      name: "about-selected",
      timeoutMs: 5_000,
      intervalMs: 100,
    });
    await engine.key("SELECT");
    await engine.waitForScreen(isAbout, { name: "about", timeoutMs: 5_000, intervalMs: 100 });

    await engine.key("SOFTLEFT");
    await engine.waitForScreen(isContactSelected, {
      name: "contact-selected",
      timeoutMs: 5_000,
      intervalMs: 100,
    });

    // 选择后 guest 调用 mr_call 拨打客服电话，随后回到“关于”页面。
    await engine.key("SELECT", { waitForDraw: false });
    await engine.waitForScreen(isAbout, { name: "about-returned", timeoutMs: 5_000, intervalMs: 100 });
    await engine.delay(1_000);
    await engine.key("SOFTLEFT");
    await engine.waitForScreen(isContactSelected, {
      name: "menu-reopened",
      timeoutMs: 5_000,
      intervalMs: 100,
    });

    await engine.stop();
    const stderr = await readFile(engine.stderrPath, "utf8");
    expect(stderr).not.toContain("MR fault");
  }, 60_000);
});
