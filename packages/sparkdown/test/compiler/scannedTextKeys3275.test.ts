import { describe, expect, test } from "vitest";
import { captureProgramAssets } from "../../src/program/programSceneAssets";
import { programSession } from "../program/programHarness";

describe("a Luau string never pollutes the compiled-directive scan cache (I-3275)", () => {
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
