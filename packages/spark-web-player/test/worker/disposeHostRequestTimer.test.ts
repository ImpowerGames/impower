import { MessageProtocol } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { ListSavesMessage } from "@impower/spark-editor-protocol/src/protocols/preview/ListSavesMessage";
import { describe, expect, it } from "vitest";
import { SavesController } from "../../src/saves/SavesController";
import { createPlayerHarness, MAIN_URI } from "./playerHarness";

const SOURCE = `scene start
  HERO:
    Hello.
end
`;

describe("GamePlayerController.dispose host-request timers", () => {
  it("clears pending requestHost timer and window listener and rejects immediately on dispose", async () => {
    const h = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: SOURCE }],
      startFrom: { file: MAIN_URI, line: 2 },
    });

    const activeTimers = new Set<ReturnType<typeof setTimeout>>();
    const realSetTimeout = globalThis.setTimeout;
    const realClearTimeout = globalThis.clearTimeout;
    const activeListeners = new Set<EventListenerOrEventListenerObject>();
    const realAddEventListener = window.addEventListener.bind(window);
    const realRemoveEventListener = window.removeEventListener.bind(window);

    globalThis.setTimeout = ((fn: (...args: any[]) => void, delay?: number, ...args: any[]) => {
      let id: ReturnType<typeof setTimeout>;
      id = realSetTimeout(() => {
        activeTimers.delete(id);
        fn(...args);
      }, delay);
      activeTimers.add(id);
      return id;
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout> | undefined) => {
      if (id !== undefined) {
        activeTimers.delete(id);
      }
      realClearTimeout(id);
    }) as typeof clearTimeout;
    window.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: any) => {
      if (type === MessageProtocol.event) {
        activeListeners.add(listener);
      }
      realAddEventListener(type, listener, options);
    }) as typeof window.addEventListener;
    window.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: any) => {
      if (type === MessageProtocol.event) {
        activeListeners.delete(listener);
      }
      realRemoveEventListener(type, listener, options);
    }) as typeof window.removeEventListener;

    let remainingTimersAfterDispose = -1;
    let remainingListenersAfterDispose = -1;
    let outcome = "";
    let timersAfterPostDisposeCall = -1;
    let listenersAfterPostDisposeCall = -1;
    try {
      const pending = (h.controller as any).requestHost(ListSavesMessage.type, {}, 5000) as Promise<unknown>;
      expect(activeTimers.size).toBe(1);
      expect(activeListeners.size).toBe(1);

      h.dispose();
      remainingTimersAfterDispose = activeTimers.size;
      remainingListenersAfterDispose = activeListeners.size;

      outcome = await Promise.race([
        pending.then(
          () => "resolved",
          () => "rejected",
        ),
        new Promise<string>((resolve) => realSetTimeout(() => resolve("still-pending"), 50)),
      ]);

      await expect(
        (h.controller as any).requestHost(ListSavesMessage.type, {}, 5000),
      ).rejects.toThrow();
      timersAfterPostDisposeCall = activeTimers.size;
      listenersAfterPostDisposeCall = activeListeners.size;
    } finally {
      for (const id of activeTimers) {
        realClearTimeout(id);
      }
      activeTimers.clear();
      globalThis.setTimeout = realSetTimeout;
      globalThis.clearTimeout = realClearTimeout;
      window.addEventListener = realAddEventListener;
      window.removeEventListener = realRemoveEventListener;
    }

    expect(remainingTimersAfterDispose).toBe(0);
    expect(remainingListenersAfterDispose).toBe(0);
    expect(outcome).toBe("rejected");
    expect(timersAfterPostDisposeCall).toBe(0);
    expect(listenersAfterPostDisposeCall).toBe(0);
  });

  it("does not arm a SavesController note timer when a pending save rejects after dispose", async () => {
    let rejectWrite!: (err: Error) => void;
    let markWriteStarted!: () => void;
    const writeStarted = new Promise<void>((resolve) => {
      markWriteStarted = resolve;
    });
    const saves = new SavesController({
      requestHost: () =>
        new Promise((_, reject) => {
          rejectWrite = reject;
          markWriteStarted();
        }),
      askWorker: async () => ({
        save: {
          id: "save-1",
          kind: "manual",
          name: "Test",
          scene: "start",
          line: 1,
          time: 1,
          data: "{}",
        },
      }) as any,
      playing: () => true,
      canPlace: () => true,
      run: () => 1,
      playFromSave: async () => {},
      changed: () => {},
    });

    const activeTimers = new Set<ReturnType<typeof setTimeout>>();
    const realSetTimeout = globalThis.setTimeout;
    const realClearTimeout = globalThis.clearTimeout;
    globalThis.setTimeout = ((fn: (...args: any[]) => void, delay?: number, ...args: any[]) => {
      let id: ReturnType<typeof setTimeout>;
      id = realSetTimeout(() => {
        activeTimers.delete(id);
        fn(...args);
      }, delay);
      activeTimers.add(id);
      return id;
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout> | undefined) => {
      if (id !== undefined) {
        activeTimers.delete(id);
      }
      realClearTimeout(id);
    }) as typeof clearTimeout;

    let remainingTimers = -1;
    try {
      const savePromise = saves.saveHere();
      await writeStarted;
      saves.dispose();
      rejectWrite(new Error("Cancelled preview/writeSave: controller disposed."));
      await savePromise;
      remainingTimers = activeTimers.size;
    } finally {
      for (const id of activeTimers) {
        realClearTimeout(id);
      }
      activeTimers.clear();
      globalThis.setTimeout = realSetTimeout;
      globalThis.clearTimeout = realClearTimeout;
    }

    expect(remainingTimers).toBe(0);
  });
});
