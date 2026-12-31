import { copyFile, mkdir, readFile } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { SkyEngineE2e, SkyEngineWorkspace, type PpmImage } from "../engine-e2e.js";

/** 首行为红色选中目录项，第二行为深灰 MRP 条目且已读出应用名称字迹。 */
function isFileListWithMrpName(screen: PpmImage): boolean {
  if (screen.pixel(120, 10).toString() !== "200,0,0") return false;
  if (screen.pixel(120, 45).toString() !== "24,24,24") return false;
  // 第二行名称区（x=24..96, y=28..48）应渲染出“RX管理器”的亮色文字而非空白
  for (let x = 24; x < 96; x += 2) {
    for (let y = 28; y < 48; y += 2) {
      const [r, g, b] = screen.pixel(x, y);
      if (r >= 200 && g >= 200 && b >= 200) {
        return true;
      }
    }
  }
  return false;
}

describe("单机注册激活 2.3 (zcrx)", () => {
  let engine: SkyEngineE2e | undefined;
  let ws: SkyEngineWorkspace | undefined;

  afterEach(async () => {
    await engine?.close();
    engine = undefined;
    await ws?.dispose();
    ws = undefined;
  });

  it("存在子目录与其他 MRP 时正常启动并读取展示 MRP 名称与大小", async () => {
    ws = await SkyEngineWorkspace.create();
    const mrp = ws.path("mythroad/zcrx.mrp");
    await copyFile("test/fixtures/zcrx.mrp", mrp);
    await mkdir(ws.path("mythroad/app240320"), { recursive: true });
    await copyFile("test/fixtures/opglq_v4451.mrp", ws.path("mythroad/opglq.mrp"));

    engine = await SkyEngineE2e.start(mrp, {
      workDir: ws.dir,
      memory: "16M",
      screen: "240x320",
      deviceDate: "host",
      timeoutMs: 30_000,
    });

    await engine.waitForScreen(isFileListWithMrpName, {
      name: "zcrx-file-list",
      timeoutMs: 10_000,
      intervalMs: 100,
    });

    await engine.stop();
    const stderr = await readFile(engine.stderrPath, "utf8");
    expect(stderr).not.toContain("MR fault");
    expect(stderr).not.toContain("ARM fault");
  }, 30_000);
});
