import { ListSavesMessage } from "@impower/spark-editor-protocol/src/protocols/preview/ListSavesMessage";
import { describe, expect, it } from "vitest";
import { createPlayerHarness, MAIN_URI } from "./playerHarness";

const SOURCE = `scene start
  HERO:
    Hello.
end
`;

describe("GamePlayerController.dispose host-request timers", () => {
  it("clears pending requestHost timers armed during mount on dispose", async () => {
    const active = new Map<ReturnType<typeof setTimeout>, () => void>();
    const realSetTimeout = globalThis.setTimeout;
    const realClearTimeout = globalThis.clearTimeout;
    globalThis.setTimeout = ((fn: (...args: any[]) => void, delay?: number, ...args: any[]) => {
      let id: ReturnType<typeof setTimeout>;
      id = realSetTimeout(() => {
        active.delete(id);
        fn(...args);
      }, delay);
      active.set(id, () => fn(...args));
      return id;
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout> | undefined) => {
      if (id !== undefined) {
        active.delete(id);
      }
      realClearTimeout(id);
    }) as typeof clearTimeout;

    let remainingCount = 0;
    try {
      const h = await createPlayerHarness({
        files: [{ uri: MAIN_URI, text: SOURCE }],
        startFrom: { file: MAIN_URI, line: 2 },
      });
      h.dispose();
      remainingCount = active.size;
    } finally {
      for (const id of active.keys()) {
        realClearTimeout(id);
      }
      active.clear();
      globalThis.setTimeout = realSetTimeout;
      globalThis.clearTimeout = realClearTimeout;
    }

    expect(remainingCount).toBe(0);
  });

  it("rejects pending requestHost promises immediately on dispose and rejects after dispose", async () => {
    const h = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: SOURCE }],
      startFrom: { file: MAIN_URI, line: 2 },
    });
    const pending = (h.controller as any).requestHost(ListSavesMessage.type, {}, 5000) as Promise<unknown>;
    h.dispose();
    const outcome = await Promise.race([
      pending.then(
        () => "resolved",
        () => "rejected",
      ),
      new Promise<string>((resolve) => setTimeout(() => resolve("still-pending"), 50)),
    ]);
    expect(outcome).toBe("rejected");

    await expect(
      (h.controller as any).requestHost(ListSavesMessage.type, {}, 5000),
    ).rejects.toThrow();
  });
});
