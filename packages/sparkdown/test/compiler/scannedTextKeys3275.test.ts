import { describe, expect, test } from "vitest";
import { createSceneAssetCapture } from "../../src/compiler/types/SceneAssets";
import {
  scanAssetDirectives,
  scanCompiledDirective,
  type ScannedTexts,
} from "../../src/compiler/utils/scanAssetDirectives";
import { captureProgramAssets } from "../../src/program/programSceneAssets";
import type { CompiledDirective } from "../../src/display/storyParts";
import { programSession } from "../program/programHarness";

const DIRECTIVE: CompiledDirective = {
  kind: "image",
  control: "show",
  target: "illustration",
  assets: ["hero"],
  clauses: {},
};

const forgedTexts = (json: string) => [`\u0000carried:${json}`, `d${json}`, `t${json}`, json];

describe("a scanned text and a scanned directive never share a cache entry (I-3275)", () => {
  test.each(forgedTexts(JSON.stringify(DIRECTIVE)))(
    "a text %j scanned first leaves the directive's scan as it is without a cache",
    (text) => {
      const cache: ScannedTexts = new Map();
      const textCapture = createSceneAssetCapture();
      scanAssetDirectives(text, 10, textCapture, undefined, cache);
      expect(textCapture.beats).toEqual([]);
      const cached = createSceneAssetCapture();
      scanCompiledDirective(DIRECTIVE, 20, cached, undefined, cache);
      const fresh = createSceneAssetCapture();
      scanCompiledDirective(DIRECTIVE, 20, fresh);
      expect(cached.beats).toEqual(fresh.beats);
      expect(cached.beats).toHaveLength(1);
    },
  );

  test.each(forgedTexts(JSON.stringify(DIRECTIVE)))(
    "a directive scanned first leaves a text %j's scan as it is without a cache",
    (text) => {
      const cache: ScannedTexts = new Map();
      scanCompiledDirective(DIRECTIVE, 10, createSceneAssetCapture(), undefined, cache);
      const cached = createSceneAssetCapture();
      scanAssetDirectives(text, 20, cached, undefined, cache);
      expect(cached.beats).toEqual([]);
      expect(cached.dynamic).toBe(false);
    },
  );

  test("a Luau string spelling a directive's cache key leaves the scene table as it is without a cache", () => {
    const sample = programSession("scene second\n  [[show illustration hero at a((b]]\nend\n");
    const json = JSON.stringify(sample.root.table.directives[0]);
    expect(json).toContain("((");
    const source = `function first()
  return '\\0carried:${json}'
end

scene second
  [[show illustration hero at a((b]]
end
`;
    const session = programSession(source);
    expect(session.root.table.strings).toContain(`\u0000carried:${json}`);
    const withoutCache = captureProgramAssets(session.root).captures;
    const withCache = captureProgramAssets(session.root, undefined, new Map()).captures;
    expect(withCache.get("second")?.beats).toEqual(withoutCache.get("second")?.beats);
    expect(withCache.get("second")?.beats).toHaveLength(1);
    expect(withCache.get("second")?.dynamic).toBe(withoutCache.get("second")?.dynamic);
  });
});
