import { access, copyFile, readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SkyEngineE2e,
  SkyEngineWorkspace,
  type PpmImage,
  type SkyEngineE2eOptions,
} from "../engine-e2e.js";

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

function isDialog(screen: PpmImage): boolean {
  return screen.uniqueColorCount() === 2 && screen.pixel(0, 294).toString() === "0,252,0";
}

/** 信息页中一个 8 像素宽字符的点阵；文字为黄色，背景为蓝色。 */
function glyph(screen: PpmImage, x: number, y: number): string {
  let bits = "";
  for (let row = 0; row < 12; row++) {
    for (let column = 0; column < 8; column++) {
      bits += screen.pixel(x + column, y + row)[2] < 60 ? "1" : "0";
    }
  }
  return bits;
}

async function exists(file: string): Promise<boolean> {
  return access(file).then(() => true, () => false);
}

describe("冒泡MRP列表 v2060", () => {
  let engine: SkyEngineE2e | undefined;
  let ws: SkyEngineWorkspace | undefined;

  afterEach(async () => {
    await engine?.close();
    engine = undefined;
    await ws?.dispose();
    ws = undefined;
  });

  async function startToList(options: SkyEngineE2eOptions = {}): Promise<SkyEngineE2e> {
    const started = await SkyEngineE2e.start("test/fixtures/sky_dsm_gm_v2060.mrp", {
      workDir: ws!.dir,
      ...options,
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

  /** 复制一个应用到列表目录并选中它：前两行是目录，第三行是该应用。 */
  async function startWithAppSelected(): Promise<{ list: SkyEngineE2e; app: string }> {
    ws = await SkyEngineWorkspace.create();
    const app = path.join(ws.dir, "mythroad", "gfhcq.mrp");
    await copyFile("test/fixtures/gfhcq.mrp", app);
    const list = await startToList();
    await moveDown(list, 1);
    await moveDown(list, 2);
    return { list, app };
  }

  async function openDialog(target: SkyEngineE2e, key: "1" | "8"): Promise<PpmImage> {
    await target.key(key, { holdMs: 80, waitForDraw: false });
    const dialog = await target.waitForScreen(isDialog, {
      name: "dialog",
      timeoutMs: 5_000,
      intervalMs: 100,
    });
    await target.delay(300);
    return dialog;
  }

  /** 删除应用时先询问数据目录，再询问应用文件；停在第二个询问上。 */
  async function openDeleteFileDialog(target: SkyEngineE2e): Promise<void> {
    const dataDialog = await openDialog(target, "8");
    await target.key("RIGHT_SOFT", { holdMs: 80, waitForDraw: false });
    await target.waitForScreen(
      (screen) => isDialog(screen) && screen.diffPixelCount(dataDialog) > 0,
      { name: "delete-file", timeoutMs: 5_000, intervalMs: 100 },
    );
    await target.delay(300);
  }

  async function waitForListAfterDialog(target: SkyEngineE2e, row: number): Promise<void> {
    await target.waitForScreen((screen) => isRowSelected(screen, row), {
      name: "after-dialog",
      timeoutMs: 5_000,
      intervalMs: 100,
    });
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

  it("16M 内存下首次启动进入列表", async () => {
    ws = await SkyEngineWorkspace.create();
    const list = await startToList({ memory: "16M" });
    await moveDown(list, 1);
    await stopWithoutFault(list);
  });

  it("从列表启动其他应用", async () => {
    const { list } = await startWithAppSelected();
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

  it("删除应用：取消时保留文件，确定后才删除", async () => {
    const { list, app } = await startWithAppSelected();

    await openDeleteFileDialog(list);
    await list.key("RIGHT_SOFT", { holdMs: 80, waitForDraw: false });
    await waitForListAfterDialog(list, 2);
    await list.delay(300);
    // 关闭“感谢不删之恩”提示
    await list.key("ENTER", { holdMs: 80, waitForDraw: false });
    await list.delay(500);
    expect(await exists(app)).toBe(true);

    await openDeleteFileDialog(list);
    await list.key("LEFT_SOFT", { holdMs: 80, waitForDraw: false });
    // 文件从列表消失，选中行上移
    await waitForListAfterDialog(list, 1);
    expect(await exists(app)).toBe(false);
    await stopWithoutFault(list);
  });

  it("移动应用到子目录", async () => {
    const { list, app } = await startWithAppSelected();
    const moved = path.join(path.dirname(app), "app240320", "gfhcq.mrp");

    await openDialog(list, "1");
    await list.key("LEFT_SOFT", { holdMs: 80, waitForDraw: false });
    await waitForListAfterDialog(list, 2);
    expect(await exists(app)).toBe(true);
    await list.delay(300);
    // 选中第一行的目录，确认后移入
    for (const row of [1, 0]) {
      await list.key("UP", { holdMs: 80, waitForDraw: false });
      await list.waitForScreen((screen) => isRowSelected(screen, row), {
        name: `move-row-${row}`,
        timeoutMs: 5_000,
        intervalMs: 50,
      });
      await list.delay(300);
    }
    await list.key("ENTER", { holdMs: 80, waitForDraw: false });
    // 应用先复制再删除原文件
    await vi.waitFor(async () => expect(await exists(app)).toBe(false), {
      timeout: 5_000,
      interval: 100,
    });
    expect(await exists(moved)).toBe(true);
    await stopWithoutFault(list);
  });

  it("手机信息页显示存储空间，可以打开和关闭", async () => {
    ws = await SkyEngineWorkspace.create();
    const list = await startToList();

    await list.key("9", { holdMs: 80, waitForDraw: false });
    const info = await list.waitForPixel(200, 262, [128, 128, 248], {
      name: "phone-info",
      timeoutMs: 5_000,
      intervalMs: 100,
    });
    // 手机存储和存储卡都显示“128M/256M”；查询失败时是“0err/0err”，两个 r 相同
    for (const [x, y] of [[95, 225], [83, 238]]) {
      const text = Array.from({ length: 9 }, (_, index) => glyph(info, x + index * 8, y));
      expect(text[3]).toBe(text[8]);
      expect(text[1]).toBe(text[5]);
      expect(text[2]).not.toBe(text[3]);
    }
    await list.delay(300);
    await list.key("ENTER", { holdMs: 80, waitForDraw: false });
    await list.waitForScreen((screen) => isListWithSelectedRow(screen, 0), {
      name: "phone-info-closed",
      timeoutMs: 5_000,
      intervalMs: 100,
    });
    await list.delay(300);
    await moveDown(list, 1);
    await stopWithoutFault(list);
  });
});
