import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { SkyEngineE2e, SkyEngineWorkspace, type PpmImage } from "../engine-e2e.js";

/**
 * 传奇2联网版 v1005 按约 950KB（0xed800）的总内存规划自身：启动时用
 * “平台堆长度 + 自有内存池”与该目标比较，不足部分通过 mr_platEx(1014)
 * 申请扩展内存并建立自有内存池，游戏对象表随后从该池分配。
 *
 * 每个对象有一个动画资源槽字节，创建对象时才写入；玩家角色（类型 3）要到开场
 * 剧情结束后才创建，但每帧主循环从进入世界起就启用并更新该对象。剧情期间它的
 * 槽号只是对象表的初始内容：来自新映射的扩展内存时为 0，指向进入世界时固定
 * 装入槽 0 的特效资源，不会出错。
 *
 * 平台堆不小于目标值时游戏不申请扩展内存，对象表改由 cfunction.ext 自带的
 * 首次适配堆分配。该堆把空闲块头 {next, size} 放在块首，复用块的用户数据
 * 首字正是残留的空闲块大小；以它为槽号查 60 项资源槽表时越界取到野指针，
 * 触发 ARM fault（表现为“开始游戏后闪退”）。
 *
 * 768K 档位对应应用堆小于该目标的机型，游戏走扩展内存路径正常进入场景。
 */
const MRP = "test/fixtures/cq2_v1005.mrp";

/** 所有默认 Skymobi 主机指向本机关闭端口，流程不依赖外部网络。 */
const OFFLINE_DNS = [
  "211.155.236.18",
  "freeads.51mrp.com",
  "help.proxy.51mrp.com",
  "proxy.51mrp.com",
  "proxy2.51mrp.com",
  "rop.skymobiapp.com",
  "spd.skymobiapp.com",
  "wap.skmeg.com"
].map(host => `${host}->127.0.0.1:9`).join(";");

type Rgb = readonly [number, number, number];
type Key = Parameters<SkyEngineE2e["key"]>[0];

const WHITE: Rgb = [248, 252, 248];
const PURPLE: Rgb = [56, 32, 112];
const OLIVE: Rgb = [88, 92, 40];

function same(screen: PpmImage, x: number, y: number, expected: Rgb): boolean {
  return screen.pixel(x, y).every((value, index) => value === expected[index]);
}

function rowHasInk(screen: PpmImage, y0: number, y1: number): boolean {
  for (let y = y0; y <= y1; y++) {
    for (let x = 0; x < screen.width; x++) {
      if (!same(screen, x, y, [0, 0, 0])) return true;
    }
  }
  return false;
}

/** “本游戏内存需求较大……”检测说明页：标题、正文与软键栏。 */
function isMemoryCheckPrompt(screen: PpmImage): boolean {
  return screen.uniqueColorCount() === 2
    && rowHasInk(screen, 6, 21)
    && rowHasInk(screen, 79, 94)
    && rowHasInk(screen, 298, 313);
}

/** “是否开启声音？”：只有居中一行提示和软键栏。 */
function isSoundPrompt(screen: PpmImage): boolean {
  return screen.uniqueColorCount() === 2
    && !rowHasInk(screen, 6, 21)
    && !rowHasInk(screen, 79, 94)
    && rowHasInk(screen, 104, 119)
    && rowHasInk(screen, 299, 314);
}

function isTitle(screen: PpmImage): boolean {
  return screen.uniqueColorCount() > 150 && same(screen, 120, 160, [248, 220, 176]);
}

/** netpay 插件的“注册游戏”页。 */
function isRegisterPage(screen: PpmImage): boolean {
  return same(screen, 120, 5, [0, 96, 200]) && same(screen, 120, 150, [104, 104, 224]);
}

function isSaveSlotMenu(screen: PpmImage): boolean {
  return same(screen, 120, 130, PURPLE) && same(screen, 10, 305, WHITE) && !same(screen, 60, 65, OLIVE);
}

function isClassDescription(screen: PpmImage): boolean {
  return same(screen, 60, 65, OLIVE) && same(screen, 120, 130, PURPLE) && same(screen, 120, 218, PURPLE);
}

function isClassSelection(screen: PpmImage): boolean {
  return same(screen, 60, 65, OLIVE) && !isClassDescription(screen);
}

/** 开场剧情字幕：黑底白字，右下角红色“下一页”。 */
function isStory(screen: PpmImage): boolean {
  return screen.uniqueColorCount() <= 4 && same(screen, 230, 305, [248, 0, 0]);
}

/** 进入地图后的首个场景：上方墙体、下方紫色对话框。 */
function isGameScene(screen: PpmImage): boolean {
  return screen.uniqueColorCount() > 100
    && same(screen, 120, 10, [112, 48, 64])
    && same(screen, 2, 290, PURPLE)
    && same(screen, 237, 318, PURPLE);
}

describe("传奇2联网版 start game", () => {
  let engine: SkyEngineE2e | undefined;
  let workspace: SkyEngineWorkspace | undefined;

  afterEach(async () => {
    await engine?.close();
    engine = undefined;
    await workspace?.dispose();
    workspace = undefined;
  });

  /** 状态型按键可能不产生新帧，因此按键后以目标画面判定是否生效，必要时重按。 */
  async function advance(
    app: SkyEngineE2e,
    key: Key,
    target: (screen: PpmImage) => boolean,
    name: string
  ): Promise<PpmImage> {
    for (let attempt = 0; attempt < 5; attempt++) {
      await app.key(key, { waitForDraw: false });
      try {
        return await app.waitForScreen(target, { name, timeoutMs: 4_000, intervalMs: 200 });
      } catch {
        // The previous screen may not accept input yet; press again.
      }
    }
    throw new Error(`${key} did not reach ${name}`);
  }

  it("enters the first map after creating a character with 768K memory", async () => {
    workspace = await SkyEngineWorkspace.create();
    const app = engine = await SkyEngineE2e.start(MRP, {
      workDir: workspace.dir,
      memory: "768K",
      screen: "240x320",
      dnsMap: OFFLINE_DNS,
      timeoutMs: 60_000
    });

    await app.waitForScreen(isMemoryCheckPrompt, { name: "memory-check", timeoutMs: 60_000 });
    await advance(app, "SOFTLEFT", isSoundPrompt, "sound-prompt");
    await advance(app, "SOFTRIGHT", isTitle, "title");

    // 首次开始游戏先经过 netpay 注册页，确认后回到标题再进入存档选择。
    const afterStart = await advance(app, "ENTER", s => isRegisterPage(s) || isSaveSlotMenu(s), "start");
    if (isRegisterPage(afterStart)) {
      await advance(app, "SOFTLEFT", isTitle, "title-after-register");
      await advance(app, "ENTER", isSaveSlotMenu, "save-slot");
    }
    await advance(app, "SOFTLEFT", isClassSelection, "class-select");
    await advance(app, "SOFTLEFT", isClassDescription, "class-description");

    // 确认职业后生成主角；修复前此处以 ARM fault 退出。
    await advance(app, "SOFTLEFT", isStory, "story");
    await advance(app, "SOFTLEFT", isGameScene, "game-scene");

    await app.delay(1_000);
    expect(isGameScene(await app.screen("game-scene-later"))).toBe(true);

    await app.stop();
    expect(await readFile(app.stderrPath, "utf8")).not.toMatch(/MR fault|ARM fault/);
  }, 180_000);
});
