// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createScreenplayPageRunner, type ManagedPage, type ViewportSize } from "./helpers/screenplayPageRunner";

interface FakePage extends ManagedPage {
  id: number;
  viewports: ViewportSize[];
  resets: number;
  closed: boolean;
}

const makeFakePage = (id: number, onClose?: () => Promise<void>): FakePage => ({
  id,
  viewports: [],
  resets: 0,
  closed: false,
  async setViewportSize(size) {
    this.viewports.push({ ...size });
  },
  async close() {
    this.closed = true;
    if (onClose) await onClose();
  },
});

describe("createScreenplayPageRunner", () => {
  it("reuses one page across runs and resizes only when the viewport changes", async () => {
    const opened: FakePage[] = [];
    const runner = createScreenplayPageRunner({
      openPage: async (viewport) => {
        const page = makeFakePage(opened.length + 1);
        page.viewports.push({ ...viewport });
        opened.push(page);
        return page;
      },
      resetPage: async (page) => {
        page.resets += 1;
      },
    });

    const first = await runner.run("a", { width: 800, height: 600 }, async (p) => p.id);
    const second = await runner.run("b", { width: 800, height: 600 }, async (p) => p.id);
    const third = await runner.run("c", { width: 470, height: 600 }, async (p) => p.id);
    await runner.close();

    expect([first, second, third]).toEqual([1, 1, 1]);
    expect(opened).toHaveLength(1);
    expect(opened[0]!.viewports).toEqual([
      { width: 800, height: 600 },
      { width: 470, height: 600 },
    ]);
    expect(opened[0]!.resets).toBe(2);
    expect(opened[0]!.closed).toBe(true);
  });

  it("discards a stalled page and retries on a fresh page", async () => {
    const opened: FakePage[] = [];
    let rejectStalled: ((error: Error) => void) | undefined;
    const runner = createScreenplayPageRunner({
      openPage: async () => {
        const id = opened.length + 1;
        const page = makeFakePage(id, async () => {
          if (id === 1) rejectStalled?.(new Error("Target page closed"));
        });
        opened.push(page);
        return page;
      },
      resetPage: async () => {},
      attemptTimeoutMs: 30,
      closeTimeoutMs: 30,
      maxAttempts: 2,
    });

    const result = await runner.run("stalled-once", { width: 800, height: 600 }, (page) => {
      if (page.id === 1) {
        return new Promise<string>((_resolve, reject) => {
          rejectStalled = reject;
        });
      }
      return Promise.resolve(`recovered-on-${page.id}`);
    });
    await runner.close();

    expect(result).toBe("recovered-on-2");
    expect(opened).toHaveLength(2);
    expect(opened[0]!.closed).toBe(true);
    expect(opened[1]!.closed).toBe(true);
  });

  it("fails with the operation label when every attempt stalls and does not hang if close stalls", async () => {
    const opened: FakePage[] = [];
    const runner = createScreenplayPageRunner({
      openPage: async () => {
        const page = makeFakePage(opened.length + 1, () => new Promise<void>(() => {}));
        opened.push(page);
        return page;
      },
      resetPage: async () => {},
      attemptTimeoutMs: 25,
      closeTimeoutMs: 25,
      maxAttempts: 2,
    });

    await expect(
      runner.run("scrolled(760px)", { width: 800, height: 600 }, () => new Promise(() => {})),
    ).rejects.toThrow(/scrolled\(760px\).*attempt 2\/2/);
    await runner.close();

    expect(opened).toHaveLength(2);
  });

  it("closes a late-resolving openPage after timeout without overwriting sharedPage or invoking operation", async () => {
    const opened: FakePage[] = [];
    const seenIds: number[] = [];
    let resolveStalledOpen: ((page: FakePage) => void) | undefined;

    const runner = createScreenplayPageRunner({
      openPage: async () => {
        const id = opened.length + 1;
        const page = makeFakePage(id);
        opened.push(page);
        if (id === 1) {
          return new Promise<FakePage>((resolve) => {
            resolveStalledOpen = resolve;
          });
        }
        return page;
      },
      resetPage: async (page) => {
        page.resets += 1;
      },
      attemptTimeoutMs: 25,
      closeTimeoutMs: 25,
      maxAttempts: 2,
    });

    const first = await runner.run("late-open", { width: 800, height: 600 }, async (page) => {
      seenIds.push(page.id);
      return page.id;
    });

    resolveStalledOpen!(opened[0]!);
    await new Promise((resolve) => setTimeout(resolve, 20));

    const second = await runner.run("after-late-open", { width: 800, height: 600 }, async (page) => {
      seenIds.push(page.id);
      return page.id;
    });
    await runner.close();

    expect([first, second]).toEqual([2, 2]);
    expect(seenIds).toEqual([2, 2]);
    expect(opened[0]!.closed).toBe(true);
    expect(opened[1]!.closed).toBe(true);
  });
});
