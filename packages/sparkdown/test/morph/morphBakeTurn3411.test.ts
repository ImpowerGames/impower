import { describe, expect, test } from "vitest";
import { createMorphHost } from "../../src/morph/hosts";
import { MorphBakeService, type MorphLoad } from "../../src/morph/service";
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

  const queued = () => {
    const runs: { key: string; finish: () => void }[] = [];
    const reads: string[] = [];
    const service = new MorphBakeService({
      limits: { maxConcurrentBakes: 1 },
      bake: (input) => new Promise<MorphArtifact>((resolve) => runs.push({ key: input.key, finish: () => resolve(artifactFor(input.key)) })),
    });
    const load = (key: string) => async (): Promise<MorphLoad> => ({
      kind: "bake",
      read: async () => {
        reads.push(key);
        return { input: { source: "<svg/>", selection: {}, recipes: [blink()], key }, source: key };
      },
    });
    return { service, runs, reads, load };
  };

  test("a bake cancelled while it waits for its turn never reads its artwork", async () => {
    const { service, runs, reads, load } = queued();
    const leaving = new AbortController();
    const a = service.request("a", load("a"));
    const b = service.request("b", load("b"), { signal: leaving.signal });
    const c = service.request("c", load("c"));
    await settle();
    leaving.abort();
    await expect(b).rejects.toBeDefined();
    runs[0]!.finish();
    await settle();
    expect(reads).toEqual(["a", "c"]);
    runs[1]!.finish();
    await Promise.all([a, c]);
  });

  test("a bake cancelled just as its turn comes does not read its artwork", async () => {
    const { service, runs, reads, load } = queued();
    const leaving = new AbortController();
    service.onEvent((event) => {
      if (event.type === "baked" && event.key === "a") leaving.abort();
    });
    const a = service.request("a", load("a"));
    const b = service.request("b", load("b"), { signal: leaving.signal });
    const c = service.request("c", load("c"));
    await settle();
    runs[0]!.finish();
    await a;
    await expect(b).rejects.toBeDefined();
    await settle();
    expect(reads).toEqual(["a", "c"]);
    runs[1]!.finish();
    await c;
  });

  test("a bake whose artwork cannot be read gives its turn to the next bake", async () => {
    const { service, runs, load } = queued();
    const failing = service.request("a", async (): Promise<MorphLoad> => ({
      kind: "bake",
      read: async () => {
        throw new Error("unreadable");
      },
    }));
    const next = service.request("b", load("b"));
    await expect(failing).rejects.toThrow("unreadable");
    await settle();
    expect(runs.map((r) => r.key)).toEqual(["b"]);
    runs[0]!.finish();
    await expect(next).resolves.toBeDefined();
  });
});
