import { copyFile, readFile, stat } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { SkyEngineE2e, SkyEngineWorkspace, type PpmImage } from "../engine-e2e.js";

/** 顶部蓝色标题栏（含白色“QQ用户登录”字迹）+ 浅蓝底色 + 白色 QQ 密码输入框。 */
function isLoginScreenVisible(screen: PpmImage): boolean {
  // 顶部蓝色标题栏
  const [tr, tg, tb] = screen.pixel(180, 16);
  if (tr > 20 || tg < 90 || tg > 130 || tb < 230) return false;

  // 主体浅蓝底色与白色输入框
  const [br, bg, bb] = screen.pixel(12, 140);
  if (br < 210 || bg < 230 || bb < 240) return false;
  if (screen.pixel(120, 185).toString() !== "248,252,248") return false;

  // 标题栏文字区域（x=33..115, y=9..25）应渲染出白色“QQ用户登录”字迹
  for (let x = 33; x < 115; x += 2) {
    for (let y = 9; y < 25; y += 2) {
      if (screen.pixel(x, y).toString() === "248,252,248") {
        return true;
      }
    }
  }
  return false;
}

/** QQ 号码输入框（x=82..132, y=139..156）已渲染出深蓝数字字迹。 */
function hasQqNumberInInputBox(screen: PpmImage): boolean {
  if (!isLoginScreenVisible(screen)) return false;
  for (let x = 82; x < 132; x += 2) {
    for (let y = 139; y < 156; y += 2) {
      const [r, g, b] = screen.pixel(x, y);
      if (r < 40 && g < 100 && b > 80) {
        return true;
      }
    }
  }
  return false;
}

describe("QQDSM 2007", () => {
  let engine: SkyEngineE2e | undefined;
  let ws: SkyEngineWorkspace | undefined;

  afterEach(async () => {
    await engine?.close();
    engine = undefined;
    await ws?.dispose();
    ws = undefined;
  });

  it("正常启动登录界面、通过 gui.e_create 输入号码并切换菜单与 QQ 乐园无崩溃", async () => {
    ws = await SkyEngineWorkspace.create();
    const mrp = ws.path("mythroad/QQDSM2007.mrp");
    await copyFile("test/fixtures/qqdsm2007.mrp", mrp);

    engine = await SkyEngineE2e.start(mrp, {
      workDir: ws.dir,
      memory: "2M",
      screen: "240x320",
      deviceDate: "host",
      timeoutMs: 30_000,
    });

    await engine.waitForScreen(isLoginScreenVisible, {
      name: "qqdsm2007-login",
      timeoutMs: 10_000,
      intervalMs: 100,
    });

    const dataDir = await stat(ws.path("mythroad/qqdsm"));
    expect(dataDir.isDirectory()).toBe(true);

    // 在 QQ 号码框按确认键打开 gui.e_create 编辑器并粘贴号码
    await engine.key("ENTER", { waitForDraw: false });
    await engine.paste("123456");
    await engine.waitForScreen(hasQqNumberInInputBox, {
      name: "qqdsm2007-number-entered",
      timeoutMs: 5_000,
      intervalMs: 100,
    });

    // 打开左软键菜单 -> 帮助 -> 返回 -> 进入“QQ乐园”（触发 BitmapLoad(id, "*", ...) 卸载登录页位图）
    await engine.key("SOFTLEFT");
    await engine.key("DOWN");
    await engine.key("DOWN");
    await engine.key("ENTER"); // 帮助
    await engine.key("SOFTRIGHT"); // 退出帮助回到菜单
    await engine.key("UP");
    await engine.key("ENTER"); // QQ乐园

    await engine.stop();
    const stderr = await readFile(engine.stderrPath, "utf8");
    expect(stderr).not.toContain("MR fault");
    expect(stderr).not.toContain("platform error");
  }, 30_000);
});
