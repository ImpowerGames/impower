import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";

const parsers = vi.hoisted(() => new Set<WeakRef<object>>());

vi.mock("@impower/sparkdown/src/compiler/utils/createSparkdownParser", async (importOriginal) => {
  const original = await importOriginal<typeof import("@impower/sparkdown/src/compiler/utils/createSparkdownParser")>();
  return {
    ...original,
    createSparkdownParser: (uri?: string) => {
      const parser = original.createSparkdownParser(uri);
      parsers.add(new WeakRef(parser));
      return parser;
    },
    sharedSparkdownParser: (uri?: string) => {
      const parser = original.sharedSparkdownParser(uri);
      parsers.add(new WeakRef(parser));
      return parser;
    },
  };
});

vi.mock("../../src/main/workers/workspace.worker", () => ({ default: "" }));

import { WORKER_HANG_AFTER_MS } from "../../src/main/workers/WorkerWatchdog";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";
import { installWorkspaceAdapter } from "./workspaceAdapter";

const HARNESSES = 2;

const collect = async () => {
  setFlagsFromString("--expose_gc");
  const gc = runInNewContext("gc") as () => void;
  for (let i = 0; i < 3; i++) {
    gc();
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};

const VARIANTS = ["", " with a workspace adapter", " after a worker hang"] as const;

for (const variant of VARIANTS) {
  for (let i = 1; i <= HARNESSES; i++) {
    it(`runs and disposes harness ${i}${variant}`, async () => {
      const player = await createPlayerHarness({
        files: [{ uri: MAIN_URI, text: "scene start\n  The harbor is quiet.\nend\n" }],
        startFrom: { file: MAIN_URI, line: 1 },
      });
      window.requestAnimationFrame ??= (callback) => window.setTimeout(() => callback(performance.now()), 0);
      try {
        if (variant === " with a workspace adapter") {
          installWorkspaceAdapter(player);
        }
        await player.compile();
        await player.select(1);
        await player.controller.run();
        await settle(40);
        expect(player.playing()).toBeDefined();
        if (variant === " after a worker hang") {
          player.stall();
          await player.hang({
            busyMs: WORKER_HANG_AFTER_MS,
            location: { uri: MAIN_URI, range: { start: { line: 1, character: 0 }, end: { line: 1, character: 0 } } },
            routingTo: null,
          });
          await settle(40);
        }
      } finally {
        player.dispose();
      }
    }, 120_000);
  }
}

it("leaves no parser of a disposed harness alive", async () => {
  expect(parsers.size).toBeGreaterThanOrEqual(HARNESSES * VARIANTS.length);
  await collect();
  const alive = [...parsers].filter((ref) => ref.deref() !== undefined).length;
  expect(alive).toBe(0);
});
