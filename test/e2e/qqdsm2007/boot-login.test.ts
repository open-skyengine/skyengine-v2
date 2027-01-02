import { copyFile, readFile, stat } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { SkyEngineE2e, SkyEngineWorkspace, type PpmImage } from "../engine-e2e.js";

/** 顶部蓝色标题栏（含白色“QQ用户登录”字迹）+ 浅蓝底色 + 白色 QQ 密码输入框。 */
function isLoginScreenVisible(screen: PpmImage): boolean {
  const [tr, tg, tb] = screen.pixel(180, 16);
  if (tr > 20 || tg < 90 || tg > 130 || tb < 230) return false;

  const [br, bg, bb] = screen.pixel(12, 140);
  if (br < 210 || bg < 230 || bb < 240) return false;
  if (screen.pixel(120, 185).toString() !== "248,252,248") return false;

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

  it("状态机遍历登录页控件、帮助子项、QQ 乐园 7 个分类及选项并正常退出", async () => {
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

    // 1. 登录页控件全遍历：QQ 号码编辑、QQ 密码编辑（取消）、记住密码、隐身登录、空密码登录弹窗
    await engine.key("ENTER", { waitForDraw: false });
    await engine.paste("123456");
    await engine.waitForScreen(hasQqNumberInInputBox, {
      name: "qqdsm2007-number-entered",
      timeoutMs: 5_000,
      intervalMs: 100,
    });

    await engine.key("DOWN"); // QQ 密码
    await engine.key("ENTER", { waitForDraw: false }); // 打开密码编辑器
    await engine.key("SOFTRIGHT"); // 取消密码编辑回到登录页
    await engine.key("DOWN"); // 记住密码
    await engine.key("ENTER"); // 勾选
    await engine.key("DOWN"); // 隐身登录
    await engine.key("ENTER"); // 勾选
    await engine.key("SOFTRIGHT"); // 登录 -> “密码错误”提示框
    await engine.key("SOFTRIGHT"); // 关闭提示框回到登录页

    // 2. 菜单 -> 帮助 -> 全部 3 个子项（操作说明、资费说明、关于）
    await engine.key("SOFTLEFT"); // 打开主菜单（登录 / QQ乐园 / 帮助 / 退出）
    await engine.key("DOWN");
    await engine.key("DOWN");
    await engine.key("ENTER"); // 进入“帮助”
    for (let i = 0; i < 3; i++) {
      if (i > 0) await engine.key("DOWN");
      await engine.key("ENTER"); // 打开当前帮助项
      await engine.key("SOFTRIGHT"); // 返回帮助列表
    }
    await engine.key("SOFTRIGHT"); // 返回主菜单

    // 3. 菜单 -> QQ 乐园（加载 V50 i32 格式的 menu.mr）-> 遍历全部 7 个分类（m_*.mr）
    await engine.key("UP"); // 焦点移至“QQ乐园”
    await engine.key("SOFTLEFT"); // 进入 QQ 乐园主菜单
    for (let i = 0; i < 7; i++) {
      if (i > 0) await engine.key("DOWN");
      await engine.key("SOFTLEFT"); // 进入分类（图铃下载/QQ游戏/聊天交友/网上冲浪/语音互动/非常男女/新闻体育）
      await engine.key("SOFTRIGHT"); // 分类页右软键“选项”（首项为“返回”）
      await engine.key("SOFTLEFT"); // 选择“返回”回到 QQ 乐园主菜单
    }

    // 4. 在 QQ 乐园主菜单打开“选项”（返回 / 更新版本 / 返回手机QQ / 帮助）-> “返回”回到登录页
    await engine.key("SOFTRIGHT"); // 打开“选项”
    await engine.key("DOWN");
    await engine.key("DOWN"); // 焦点移至“返回手机QQ”
    await engine.key("SOFTLEFT"); // 返回 QQ 登录页
    await engine.waitForScreen(isLoginScreenVisible, {
      name: "qqdsm2007-back-to-login",
      timeoutMs: 5_000,
      intervalMs: 100,
    });

    // 5. 从主菜单选择“退出”并确认进程正常退出
    await engine.key("SOFTLEFT");
    await engine.key("DOWN");
    await engine.key("DOWN");
    await engine.key("DOWN"); // 退出
    await engine.key("SOFTLEFT", { waitForDraw: false });
    expect(await engine.waitForExit(5_000)).toBe(true);

    await engine.stop();
    const stderr = await readFile(engine.stderrPath, "utf8");
    expect(stderr).not.toContain("MR fault");
    expect(stderr).not.toContain("platform error");
  }, 30_000);
});
