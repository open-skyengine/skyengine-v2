import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { SkyEngineE2e, SkyEngineWorkspace, type PpmImage } from "../engine-e2e.js";

/** 开机画面：蓝色背景上的企鹅，头部深色、嘴为黄色、围巾为红色。 */
function isSplash(screen: PpmImage): boolean {
  const [headRed, headGreen, headBlue] = screen.pixel(150, 40);
  const [beakRed, beakGreen, beakBlue] = screen.pixel(165, 85);
  const [scarfRed, scarfGreen, scarfBlue] = screen.pixel(160, 120);
  const [skyRed, skyGreen, skyBlue] = screen.pixel(120, 5);
  return headRed < 60 && headGreen < 60 && headBlue < 60
    && beakRed > 200 && beakGreen > 200 && beakBlue < 60
    && scarfRed > 200 && scarfGreen < 80 && scarfBlue < 60
    && skyBlue > 200 && skyRed < skyGreen && skyGreen < skyBlue;
}

describe("手机QQ v1009", () => {
  let engine: SkyEngineE2e | undefined;
  let ws: SkyEngineWorkspace | undefined;

  afterEach(async () => {
    await engine?.close();
    engine = undefined;
    await ws?.dispose();
    ws = undefined;
  });

  it("2M 内存下启动内置 netcfg 插件并显示开机画面", async () => {
    ws = await SkyEngineWorkspace.create();
    // 内置 netcfg 插件初始化时逐项执行 mr_platEx 0x90003/0x90005/0x90007 可选查询
    engine = await SkyEngineE2e.start("test/fixtures/iphoneqq_v1009.mrp", {
      workDir: ws.dir,
      memory: "2M",
    });
    await engine.waitForScreen(isSplash, { name: "splash", timeoutMs: 30_000, intervalMs: 250 });
    await engine.delay(300);
    await engine.stop();

    expect(await readFile(engine.stderrPath, "utf8")).not.toContain("MR fault");
    const netcfgLog = await readFile(ws.path("mythroad/plugins/netcfg.log"), "utf8");
    expect(netcfgLog).toContain("plat ex 0x90007 return -1");
    expect(netcfgLog).toContain("nc_Modules_init][Debug] done");
  });
});
