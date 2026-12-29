import { expect } from "vitest";
import { coordinator, finishThenPress, tick } from "./reactiveDrivers";
import { createHarness, flushMicrotasks, MAIN_URI } from "./uiTestHarness";

export type Harness = ReturnType<typeof createHarness>;

type HarnessOptions = NonNullable<Parameters<typeof createHarness>[2]>;

const wordsOf = (text: Record<string, { text?: string }[]> | undefined): string =>
  (text?.["dialogue"] ?? text?.["action"] ?? []).map((event) => event.text).join("");

export const shownLine = (h: Harness): string => wordsOf(coordinator(h)?._instructions?.text);

export async function settle(h: Harness) {
  await flushMicrotasks(10);
  for (let i = 0; i < 5; i += 1) {
    await tick(h, 0);
  }
}

async function reachWords(h: Harness) {
  for (let i = 0; i < 40 && !shownLine(h); i += 1) {
    await tick(h, i < 10 ? 0 : 16, 20);
  }
}

export function storyWays(options: Pick<HarnessOptions, "assets"> = {}) {
  const build = (source: string, row = 0, more: HarnessOptions = {}) =>
    createHarness(source, row, { autoOpenAll: false, ...options, ...more });

  async function started(source: string) {
    const h = build(source);
    await h.ready;
    expect(h.errors).toEqual([]);
    h.game.context.system.previewing = undefined;
    h.game.start();
    await flushMicrotasks(10);
    await reachWords(h);
    await settle(h);
    return h;
  }

  async function playTo(h: Harness, line: string) {
    for (let beat = 0; beat < 20 && shownLine(h) !== line; beat += 1) {
      await finishThenPress(h);
      await reachWords(h);
      await settle(h);
    }
    expect(shownLine(h)).toBe(line);
    return h;
  }

  const played = async (source: string, line: string) => playTo(await started(source), line);

  async function previewed(source: string, line: string) {
    const row = source.split("\n").findIndex((text) => text.includes(`: ${line}`) || text.trim().startsWith(line));
    expect(row).toBeGreaterThan(0);
    const h = build(source, row, { reactive: true, connect: false });
    expect(h.errors).toEqual([]);
    h.game.setStartFrom({ file: MAIN_URI, line: row });
    h.game.simulate();
    await h.reconnect();
    await flushMicrotasks(10);
    await h.preview(row);
    await flushMicrotasks(30);
    expect(h.game.simulation).toBe("success");
    return h;
  }

  async function steppedBack(source: string, line: string, last: string) {
    const h = await played(source, last);
    for (let beat = 0; beat < 20 && shownLine(h) !== line; beat += 1) {
      expect(await h.game.rollBack("beat")).toMatchObject({ moved: true });
      await settle(h);
    }
    expect(shownLine(h)).toBe(line);
    return h;
  }

  async function loaded(source: string, line: string, last: string) {
    const h = await played(source, line);
    const saved = h.game.saveHere()!.data;
    await playTo(h, last);
    expect(h.game.loadToResume(saved)).toBe(true);
    await h.reconnect();
    h.game.start();
    await settle(h);
    expect(shownLine(h)).toBe(line);
    return h;
  }

  async function resumed(source: string, line: string) {
    const saved = (await played(source, line)).game.saveHere()!.data;
    const h = build(source, 0, { beforeConnect: (game) => expect(game.loadToResume(saved)).toBe(true) });
    await h.ready;
    h.game.context.system.previewing = undefined;
    h.game.start();
    await settle(h);
    expect(shownLine(h)).toBe(line);
    return h;
  }

  async function everyWay<T>(source: string, line: string, last: string, read: (h: Harness) => T) {
    const play = read(await played(source, line));
    const after = read(await played(source, last));
    const back = await steppedBack(source, line, last);
    expect({ way: "stepped back", drawn: read(back) }).toEqual({ way: "stepped back", drawn: play });
    expect({ way: "played on", drawn: read(await playTo(back, last)) }).toEqual({ way: "played on", drawn: after });
    const load = await loaded(source, line, last);
    expect({ way: "loaded", drawn: read(load) }).toEqual({ way: "loaded", drawn: play });
    expect({ way: "loaded, played on", drawn: read(await playTo(load, last)) }).toEqual({
      way: "loaded, played on",
      drawn: after,
    });
    const resume = await resumed(source, line);
    expect({ way: "resumed", drawn: read(resume) }).toEqual({ way: "resumed", drawn: play });
    expect({ way: "resumed, played on", drawn: read(await playTo(resume, last)) }).toEqual({
      way: "resumed, played on",
      drawn: after,
    });
    expect({ way: "previewed", drawn: read(await previewed(source, line)) }).toEqual({ way: "previewed", drawn: play });
    expect({ way: "previewed on", drawn: read(await previewed(source, last)) }).toEqual({
      way: "previewed on",
      drawn: after,
    });
    return { play, after };
  }

  return { started, playTo, played, previewed, steppedBack, loaded, resumed, everyWay };
}
