import { copyFile, readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SkyEngineE2e, SkyEngineWorkspace, type PpmImage } from "../engine-e2e.js";

const ROW_HEIGHT = 24;

/** 选中行是红色渐变背景，其余行是深灰色；取行内没有文字的位置判断。 */
function isRowSelected(screen: PpmImage, row: number): boolean {
  const [red, green, blue] = screen.pixel(190, row * ROW_HEIGHT + 12);
  return red > 120 && green < 40 && blue < 40;
}

function isListWithSelectedRow(screen: PpmImage, row: number): boolean {
  // 列表下方是灰色空白背景
  return screen.pixel(120, 200).toString() === "128,128,128" && isRowSelected(screen, row);
}

describe("冒泡MRP列表 v2060 启动", () => {
  let engine: SkyEngineE2e | undefined;
  let ws: SkyEngineWorkspace | undefined;

  afterEach(async () => {
    await engine?.close();
    engine = undefined;
    await ws?.dispose();
    ws = undefined;
  });

  async function startToList(): Promise<SkyEngineE2e> {
    const started = await SkyEngineE2e.start("test/fixtures/sky_dsm_gm_v2060.mrp", {
      workDir: ws!.dir,
    });
    engine = started;
    // 首次启动会先校验字库并逐项探测平台能力
    await started.waitForScreen((screen) => isListWithSelectedRow(screen, 0), {
      name: "list",
      timeoutMs: 30_000,
      intervalMs: 250,
    });
    await started.delay(300);
    return started;
  }

  async function moveDown(target: SkyEngineE2e, row: number): Promise<void> {
    await target.key("DOWN", { holdMs: 80, waitForDraw: false });
    await target.waitForScreen((screen) => isListWithSelectedRow(screen, row), {
      name: `row-${row}`,
      timeoutMs: 5_000,
      intervalMs: 50,
    });
    await target.delay(300);
  }

  async function stopWithoutFault(target: SkyEngineE2e): Promise<void> {
    await target.stop();
    expect(await readFile(target.stderrPath, "utf8")).not.toContain("MR fault");
    await target.close();
  }

  it("首次启动进入列表并响应按键，再次启动仍正常", async () => {
    ws = await SkyEngineWorkspace.create();

    const first = await startToList();
    await moveDown(first, 1);
    // 左软键打开帮助窗口
    await first.key("LEFT_SOFT", { holdMs: 80, waitForDraw: false });
    await first.waitForPixel(200, 270, [128, 128, 248], {
      name: "help",
      timeoutMs: 5_000,
      intervalMs: 100,
    });
    await stopWithoutFault(first);

    // 应用会记住已探测过的能力，第二次启动走另一条路径
    const second = await startToList();
    await moveDown(second, 1);
    await stopWithoutFault(second);
  });

  it("从列表启动其他应用", async () => {
    ws = await SkyEngineWorkspace.create();
    await copyFile("test/fixtures/gfhcq.mrp", path.join(ws.dir, "mythroad", "gfhcq.mrp"));

    const list = await startToList();
    // 前两行是目录，第三行是复制进去的应用
    await moveDown(list, 1);
    await moveDown(list, 2);
    await list.key("ENTER", { holdMs: 80, waitForDraw: false });
    // 游戏片头之后的“是否开启音乐”询问画面，带绿色边框
    await list.waitForScreen(
      (screen) => {
        const [red, green, blue] = screen.pixel(1, 100);
        return red < 40 && green > 100 && blue < 40 && screen.pixel(120, 100).toString() === "0,0,0";
      },
      { name: "launched", timeoutMs: 20_000, intervalMs: 250 },
    );
    await stopWithoutFault(list);
  });
});
