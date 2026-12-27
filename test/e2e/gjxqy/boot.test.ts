import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { SkyEngineE2e, SkyEngineWorkspace, type PpmImage } from "../engine-e2e.js";

/**
 * 剑侠奇缘 v1008 的 cfunction.ext 在启动初始化中，会在全局对象尚未创建时
 * 通过 NULL 指针读取其 +0x14 字段。真机低地址是清零的普通 RAM，读到 0 后
 * 继续运行；平台若不映射低地址窗口，启动即以 ARM fault 失败。
 */
const MRP = "test/fixtures/gjxqy.mrp";
const PROMPT_TEXT: readonly [number, number, number] = [248, 252, 0];

function same(actual: readonly number[], expected: readonly number[]): boolean {
  return actual.every((value, index) => value === expected[index]);
}

function isMusicPrompt(screen: PpmImage): boolean {
  return same(screen.pixel(154, 145), PROMPT_TEXT)
    && same(screen.pixel(120, 60), [0, 0, 0]);
}

describe("gjxqy startup", () => {
  let engine: SkyEngineE2e | undefined;
  let workspace: SkyEngineWorkspace | undefined;

  afterEach(async () => {
    await engine?.close();
    engine = undefined;
    await workspace?.dispose();
    workspace = undefined;
  });

  it("boots from a fresh install to the music prompt", async () => {
    workspace = await SkyEngineWorkspace.create();
    engine = await SkyEngineE2e.start(MRP, {
      workDir: workspace.dir,
      memory: "2M",
      screen: "240x320"
    });

    // Logos are drawn in full color before the prompt appears.
    await engine.waitForScreen(screen => screen.uniqueColorCount() > 1000, {
      name: "logo",
      timeoutMs: 30_000
    });
    await engine.waitForScreen(isMusicPrompt, { name: "music-prompt", timeoutMs: 30_000 });

    await engine.stop();
    expect(await readFile(engine.stderrPath, "utf8")).not.toMatch(/MR fault|ARM fault/);
  });
});
