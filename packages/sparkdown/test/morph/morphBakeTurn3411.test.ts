import { describe, expect, test } from "vitest";
import { createMorphHost } from "../../src/morph/hosts";
import { MorphBakeService } from "../../src/morph/service";
import { MORPH_BAKE_FORMAT, type MorphArtifact, type MorphRef } from "../../src/morph/types";
import { blink, portrait } from "./fixtures";

const artifactFor = (key: string): MorphArtifact => ({
  format: MORPH_BAKE_FORMAT,
  key,
  morphs: ["blink"],
  groups: {},
  status: "static",
  rest: `<svg data-key='${key}'/>`,
  idPrefix: "_m0_",
  parts: [{ kind: "static", svg: "<svg/>" }],
  visibility: {},
  schedules: {},
  segments: [],
  frames: [],
  apertures: [],
  apertureEdges: [],
  clipTargets: [],
  diagnostics: [],
});

const refFor = (key: string): MorphRef => ({
  morphs: ["blink"],
  key,
  image: "bunny",
  selection: "{}",
  groups: ["eyes"],
  recipes: { blink: JSON.stringify(blink()) },
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("morph bakes waiting for their turn", () => {
  test("a bake reads its artwork only when its turn to bake comes", async () => {
    const runs: { key: string; finish: () => void }[] = [];
    const service = new MorphBakeService({
      limits: { maxConcurrentBakes: 1 },
      bake: (input) => new Promise<MorphArtifact>((resolve) => runs.push({ key: input.key, finish: () => resolve(artifactFor(input.key)) })),
    });
    const read: string[] = [];
    const host = createMorphHost({
      service,
      channel: () => undefined,
      readSource: async (ref) => {
        read.push(ref.key);
        return { text: portrait() };
      },
    });
    const requests = ["a", "b", "c"].map((key) => host.resolve(refFor(key)));
    await settle();
    expect(runs.map((r) => r.key)).toEqual(["a"]);
    expect(read).toEqual(["a"]);
    runs[0]!.finish();
    await settle();
    expect(read).toEqual(["a", "b"]);
    runs[1]!.finish();
    await settle();
    expect(read).toEqual(["a", "b", "c"]);
    runs[2]!.finish();
    expect((await Promise.all(requests)).map((h) => h.key)).toEqual(["a", "b", "c"]);
  });
});
