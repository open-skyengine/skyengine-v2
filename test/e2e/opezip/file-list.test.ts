import { readdir, readFile, writeFile, mkdir } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { SkyEngineE2e, SkyEngineWorkspace, type PpmImage } from "../engine-e2e.js";

const ROW_HEIGHT = 20;

/** 第 row 行左侧是黄色文件夹图标。 */
function isFolderRow(screen: PpmImage, row: number): boolean {
  return screen.pixel(14, 54 + row * ROW_HEIGHT).toString() === "248,208,88";
}

/** 第 row 行左侧是带深蓝色标签的文件图标。 */
function isFileRow(screen: PpmImage, row: number): boolean {
  return screen.pixel(14, 52 + row * ROW_HEIGHT).toString() === "0,0,152";
}

/** eZipManager 文件列表：标题栏、路径栏和选中的首行均为蓝色系，首行为文件夹。 */
function isFileList(screen: PpmImage): boolean {
  return screen.pixel(120, 5).toString() === "152,176,208"
    && screen.pixel(120, 35).toString() === "192,220,248"
    && screen.pixel(120, 52).toString() === "120,160,208"
    && isFolderRow(screen, 0);
}

describe("压缩文件管理器 v1001", () => {
  let engine: SkyEngineE2e | undefined;
  let ws: SkyEngineWorkspace | undefined;

  afterEach(async () => {
    await engine?.close();
    engine = undefined;
    await ws?.dispose();
    ws = undefined;
  });

  it("目录中含中文名文件和文件夹时正常列出全部条目", async () => {
    ws = await SkyEngineWorkspace.create();
    // mr_findGetNext 返回 GBK 文件名，列表按 mr_info 的类型归入文件夹或文件分组
    await mkdir(ws.path("mythroad/中文目录"));
    await writeFile(ws.path("mythroad/中文.mrp"), "");
    engine = await SkyEngineE2e.start("test/fixtures/opezip_v1001.mrp", {
      workDir: ws.dir,
      memory: "2M",
    });
    await engine.waitForScreen(isFileList, { name: "file-list", timeoutMs: 15_000, intervalMs: 100 });
    await engine.delay(500);
    const screen = await engine.screen();
    await engine.stop();

    expect(await readFile(engine.stderrPath, "utf8")).not.toContain("MR fault");
    const entries = await readdir(ws.path("mythroad"), { withFileTypes: true });
    const directories = entries.filter((entry) => entry.isDirectory()).length;
    const files = entries.length - directories;
    expect(directories).toBeGreaterThanOrEqual(4);
    for (let row = 0; row < directories; row++) {
      expect(isFolderRow(screen, row), `row ${row}`).toBe(true);
    }
    for (let row = directories; row < directories + files; row++) {
      expect(isFileRow(screen, row), `row ${row}`).toBe(true);
    }
    expect(isFolderRow(screen, directories + files)).toBe(false);
    expect(isFileRow(screen, directories + files)).toBe(false);
  });
});
