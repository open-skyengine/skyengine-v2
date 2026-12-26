import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { SkyEngineE2e, SkyEngineWorkspace, type PpmImage } from "../engine-e2e.js";

/**
 * 穿越火线 v1026 在 logo 之后询问“是否开启音乐？”。
 *
 * 该对话框由 guest 自绘：文字和底部软键栏的颜色都经过 guest 的 RGB 打包函数，
 * 该函数依据 mr_getScreenInfo 返回的位深选择 RGB565/RGB888，位深未知时返回 0。
 * 平台若不回填 mr_screeninfo.bit，整页都会被画成黑色，表现为过 logo 后黑屏，
 * 只有按键后进入菜单才恢复显示。
 */
const MRP = "test/fixtures/cf_v1026.mrp";

const SOFTKEY_BAR: readonly [number, number, number] = [72, 72, 72];
const SOFTKEY_BAR_SHADOW: readonly [number, number, number] = [24, 28, 32];
const TEXT: readonly [number, number, number] = [248, 252, 248];

function same(actual: readonly number[], expected: readonly number[]): boolean {
  return actual.every((value, index) => value === expected[index]);
}

function isMusicPrompt(screen: PpmImage): boolean {
  return same(screen.pixel(0, 300), SOFTKEY_BAR)
    && same(screen.pixel(239, 300), SOFTKEY_BAR)
    && same(screen.pixel(0, 315), SOFTKEY_BAR_SHADOW)
    && same(screen.pixel(120, 100), [0, 0, 0]);
}

/** 统计提示语所在横带内的文字像素，黑底黑字时为 0。 */
function promptTextPixels(screen: PpmImage): number {
  let count = 0;
  for (let y = 140; y < 190; y++) {
    for (let x = 0; x < screen.width; x++) {
      if (same(screen.pixel(x, y), TEXT)) count++;
    }
  }
  return count;
}

function isTitleMenu(screen: PpmImage): boolean {
  return same(screen.pixel(120, 230), TEXT)
    && same(screen.pixel(60, 250), [40, 48, 48])
    && same(screen.pixel(180, 250), [40, 48, 48]);
}

describe("穿越火线 music prompt", () => {
  let engine: SkyEngineE2e | undefined;
  let workspace: SkyEngineWorkspace | undefined;

  afterEach(async () => {
    await engine?.close();
    engine = undefined;
    await workspace?.dispose();
    workspace = undefined;
  });

  async function bootToPrompt(): Promise<SkyEngineE2e> {
    workspace = await SkyEngineWorkspace.create();
    engine = await SkyEngineE2e.start(MRP, {
      workDir: workspace.dir,
      memory: "2M",
      screen: "240x320"
    });
    const prompt = await engine.waitForScreen(isMusicPrompt, {
      name: "music-prompt",
      timeoutMs: 30_000
    });
    expect(promptTextPixels(prompt)).toBeGreaterThan(100);
    return engine;
  }

  async function savedSoundSetting(): Promise<number[]> {
    return [...await readFile(workspace!.path("mythroad/gcyhx/s.snd"))];
  }

  it("draws the prompt in visible colors after the logos", async () => {
    const app = await bootToPrompt();

    // 对话框是常驻状态，确认后续定时重绘不会把它冲成黑屏。
    await app.delay(1_000);
    const later = await app.screen("music-prompt-later");
    expect(isMusicPrompt(later)).toBe(true);
    expect(promptTextPixels(later)).toBeGreaterThan(100);

    await app.stop();
    expect(await readFile(app.stderrPath, "utf8")).not.toMatch(/MR fault|ARM fault/);
  });

  it("enables music with the left softkey and opens the title menu", async () => {
    const app = await bootToPrompt();

    await app.key("SOFTLEFT");
    await app.waitForScreen(isTitleMenu, { name: "title-menu-on", timeoutMs: 10_000 });
    expect(await savedSoundSetting()).toEqual([1]);
  });

  it("disables music with the right softkey and opens the title menu", async () => {
    const app = await bootToPrompt();

    await app.key("SOFTRIGHT");
    await app.waitForScreen(isTitleMenu, { name: "title-menu-off", timeoutMs: 10_000 });
    expect(await savedSoundSetting()).toEqual([0]);
  });
});
