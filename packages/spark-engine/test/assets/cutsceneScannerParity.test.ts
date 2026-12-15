import { type File } from "@impower/sparkdown/src/compiler/types/File";
import { createSceneAssetCapture } from "@impower/sparkdown/src/compiler/types/SceneAssets";
import { scanAssetDirectives, scanCompiledDirective } from "@impower/sparkdown/src/compiler/utils/scanAssetDirectives";
import { readDirective } from "@impower/sparkdown/src/compiler/utils/readDirective";
import { compileDirective } from "@impower/sparkdown/src/display/storyParts";
import { describe, expect, it } from "vitest";
import { createHarness } from "../ui/harness/uiTestHarness";

const ASSETS: File[] = [
  {
    uri: "inmemory:///intro.webm",
    type: "video",
    name: "intro",
    ext: "webm",
    src: "/file:/proj/intro.webm?v=1",
  },
];

const scanned = (body: string): string[] => {
  const capture = createSceneAssetCapture();
  return scanAssetDirectives(`[[${body}]]`, 0, capture)?.image ?? [];
};

const carried = (body: string) => compileDirective(readDirective("image", body));

const scannedCarried = (body: string): string[] => {
  const capture = createSceneAssetCapture();
  return scanCompiledDirective(carried(body), 0, capture)?.image ?? [];
};

const interpreter = async () => {
  const h = createHarness("-> start\n\nscene start\n  A line.\nend\n", 0, {
    assets: ASSETS,
  });
  await h.ready;
  return h.game.module.interpreter as any;
};

const CUTSCENES = [
  "play intro",
  "play intro loop",
  "play intro mute",
  "play intro using fade",
  "play intro loop mute using fade over 1s",
  "play intro:hat",
  "play  intro",
  "play\tintro loop",
];

describe("the scanner and the interpreter agree on a cutscene's video", () => {
  for (const body of CUTSCENES) {
    it(`[[${body}]]`, async () => {
      const chunk = (await interpreter()).createCutsceneChunk(carried(body));
      expect(chunk.tag).toBe("cutscene");
      expect(chunk.target).toBeTruthy();
      expect(scanned(body)).toEqual([chunk.target]);
      expect(scannedCarried(body)).toEqual([chunk.target]);
    });
  }

  it("names no layer, as the generic asset chunk would read one", async () => {
    const runtime = await interpreter();
    expect(
      runtime.createAssetChunk(carried("play intro"), "cutscene", "play", ""),
    ).toMatchObject({ control: "play", target: "intro", assets: [] });
    expect(scanned("show portrait intro")).toEqual(
      runtime.createAssetChunk(carried("show portrait intro"), "image", "show", "")
        .assets,
    );
  });
});
