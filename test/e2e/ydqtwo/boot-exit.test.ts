import { copyFile, readFile } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { SkyEngineE2e, SkyEngineWorkspace, type PpmImage } from "../engine-e2e.js";

/** 顶部黑底 + 底部灰色提示条（“请运行内容文件！5秒后退出”）并有白色字迹。 */
function isPromptVisible(screen: PpmImage): boolean {
  if (screen.pixel(10, 10).toString() !== "0,0,0") return false;
  if (screen.pixel(10, 270).toString() !== "96,96,96") return false;
  for (let x = 20; x < 220; x += 2) {
    for (let y = 268; y < 284; y += 2) {
      if (screen.pixel(x, y).toString() === "248,252,248") {
        return true;
      }
    }
  }
  return false;
}

describe("ydqtwo 阅读器", () => {
  let engine: SkyEngineE2e | undefined;
  let ws: SkyEngineWorkspace | undefined;

  afterEach(async () => {
    await engine?.close();
    engine = undefined;
    await ws?.dispose();
    ws = undefined;
  });

  it("直接启动时通过 _drawText/_dispUp 显示提示并在 5 秒后自动退出", async () => {
    ws = await SkyEngineWorkspace.create();
    const mrp = ws.path("mythroad/ydqtwo.mrp");
    await copyFile("test/fixtures/ydqtwo.mrp", mrp);

    engine = await SkyEngineE2e.start(mrp, {
      workDir: ws.dir,
      memory: "16M",
      screen: "240x320",
      deviceDate: "host",
      timeoutMs: 30_000,
    });

    await engine.waitForScreen(isPromptVisible, {
      name: "ydqtwo-prompt",
      timeoutMs: 10_000,
      intervalMs: 100,
    });

    expect(await engine.waitForExit(10_000)).toBe(true);

    await engine.stop();
    const stderr = await readFile(engine.stderrPath, "utf8");
    expect(stderr).not.toContain("MR fault");
    expect(stderr).not.toContain("platform error");
  }, 30_000);
});
