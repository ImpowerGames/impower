import { describe, expect, test } from "vitest";
import type { Game } from "../../src/game/core/classes/Game";
import { createHarness } from "../ui/harness/uiTestHarness";
import { canRun } from "@impower/sparkdown/test/vmReads";

const CONTINUES_WARNING =
  "This line begins with `..`, but the line shown before it does not end with `..`, so it does not join it.";

const runtimeErrors = (messages: any[]) =>
  messages.filter((m) => m.method === "game/runtimeError").map((m) => m.params);

const play = async (source: string) => {
  const h = createHarness(source, 0);
  await h.ready;
  h.reset();
  h.game.start();
  return h;
};

const executingLine = (h: { game: Game }) =>
  h.game.getLastExecutedDocumentLocation()?.range.start.line;

describe("a runtime warning", () => {
  const SOURCE = `store x = 0\nscene start\n  A\n  & x = 1\n  .. B\n  C\nend\n`;

  test("leaves the game running, and the next step executes", async () => {
    const h = await play(SOURCE);
    expect(runtimeErrors(h.messages)).toEqual([]);
    h.game.continue();
    const warnings = runtimeErrors(h.messages);
    expect(warnings.map((w) => [w.type, w.message])).toEqual([
      [2, CONTINUES_WARNING],
    ]);
    expect(warnings[0].location.range.start.line).toBe(4);
    expect(h.game.state).toBe("running");
    expect(canRun(h.game.vm)).toBe(true);

    h.reset();
    h.game.continue();
    expect(runtimeErrors(h.messages)).toEqual([]);
    expect(executingLine(h)).toBe(5);
  });

  test("in a block body, one for each line that begins with a lone `..`, on that line", async () => {
    const h = await play(`scene start\n  A.\n  HERO:\n    B\n    .. C\n    .. D\n  E.\nend\n`);
    h.game.continue();
    const warnings = runtimeErrors(h.messages);
    expect(
      warnings.map((w) => [w.location.range.start.line, w.message]),
    ).toEqual([
      [4, CONTINUES_WARNING],
      [5, CONTINUES_WARNING],
    ]);
  });
});

describe("a runtime error", () => {
  test("ends the story", async () => {
    const h = await play(`scene start\n  A\n  B {error("boom")}\n  C\nend\n`);
    h.game.continue();
    const errors = runtimeErrors(h.messages);
    expect(errors.map((e) => [e.type, e.message])).toEqual([[1, "boom"]]);
    expect(canRun(h.game.vm)).toBe(false);
  });

  test("raised in a display line is reported on that line", async () => {
    const h = await play(`scene start\n  A\n  {error("boom")} B\n  C\nend\n`);
    h.game.continue();
    const errors = runtimeErrors(h.messages);
    expect(errors[0].location.range.start.line).toBe(2);
    expect(errors.map((e) => e.message)).toEqual(["boom"]);
  });

  test("raised inside a function a display line calls is reported where the function raised it", async () => {
    const h = await play(
      `function f()\n  error("deep")\nend\n\nscene start\n  A\n  B {f()}\n  C\nend\n`,
    );
    h.game.continue();
    const errors = runtimeErrors(h.messages);
    expect(errors[0].location.range.start.line).toBe(1);
    expect(errors.map((e) => e.message)).toEqual(["deep"]);
  });

  test("raised inside a function a click handler calls is reported once, where the function raised it", async () => {
    const h = createHarness(
      `scene start\n  A\n  B\n  C\nend\n\nstore hp = 100\nfunction heal()\n  hp = hp + 5\n  error("broken heal")\nend\nlayout hud {\n  button "Heal" @click=heal\n}\n`,
      0,
    );
    await h.ready;
    h.game.start();
    expect(executingLine(h)).toBe(1);
    const button = h.observedElementIds()[0]!;
    h.reset();
    h.emitEvent("click", button);
    const errors = runtimeErrors(h.messages);
    expect(errors.map((e) => [e.location.range.start.line, e.message])).toEqual(
      [[9, "broken heal"]],
    );
  });

  const METAMETHOD = `store obj = setmetatable({}, { __index = function(t, k)\n  error("bad index")\nend })\n\nfunction read_item()\n  local value = obj.missing\nend\n`;
  const COMPARATOR = `store items = {3, 1, 2}\n\nfunction compare(a, b)\n  error("bad compare")\nend\n\nfunction sort_items()\n  table.sort(items, compare)\nend\n`;

  const clickReports = async (source: string) => {
    const h = createHarness(source, 0);
    await h.ready;
    h.game.start();
    const button = h.observedElementIds()[0]!;
    h.reset();
    h.emitEvent("click", button);
    return runtimeErrors(h.messages).map((e) => [
      e.location.range.start.line,
      e.message,
    ]);
  };
  const stepReports = async (source: string) => {
    const h = await play(source);
    h.game.continue();
    return runtimeErrors(h.messages).map((e) => [
      e.location.range.start.line,
      e.message,
    ]);
  };
  const lineOf = (source: string, text: string) =>
    source.split("\n").findIndex((line) => line.includes(text));

  test("raised inside a metamethod a click handler reaches is reported where the metamethod raised it", async () => {
    const source = `scene start\n  A\n  B\nend\n\n${METAMETHOD}\nlayout hud {\n  button "Read" @click=read_item\n}\n`;
    expect(await clickReports(source)).toEqual([
      [lineOf(source, `error("bad index")`), "bad index"],
    ]);
  });

  test("raised inside a comparator a click handler's sort calls is reported where the comparator raised it", async () => {
    const source = `scene start\n  A\n  B\nend\n\n${COMPARATOR}\nlayout hud {\n  button "Sort" @click=sort_items\n}\n`;
    expect(await clickReports(source)).toEqual([
      [
        lineOf(source, `error("bad compare")`),
        expect.stringMatching(/bad compare$/),
      ],
    ]);
  });

  test("raised inside a metamethod a display line reaches is reported where the metamethod raised it", async () => {
    const source = `${METAMETHOD}\nscene start\n  A\n  B {read_item()}\n  C\nend\n`;
    expect(await stepReports(source)).toEqual([
      [lineOf(source, `error("bad index")`), "bad index"],
    ]);
  });

  test("raised inside a comparator a display line's sort calls is reported where the comparator raised it", async () => {
    const source = `${COMPARATOR}\nscene start\n  A\n  B {sort_items()}\n  C\nend\n`;
    expect(await stepReports(source)).toEqual([
      [
        lineOf(source, `error("bad compare")`),
        expect.stringMatching(/bad compare$/),
      ],
    ]);
  });

  test("raised inside a comparator a metamethod's sort calls is reported where the comparator raised it", async () => {
    const source = `store items = {3, 1, 2}\n\nfunction compare(a, b)\n  error("bad compare")\nend\n\nstore obj = setmetatable({}, { __index = function(t, k)\n  table.sort(items, compare)\nend })\n\nfunction read_item()\n  local value = obj.missing\nend\n\nlayout hud {\n  button "Read" @click=read_item\n}\n\nscene start\n  A\n  B\nend\n`;
    expect(await clickReports(source)).toEqual([
      [
        lineOf(source, `error("bad compare")`),
        expect.stringMatching(/bad compare$/),
      ],
    ]);
  });

  test("carries no runtime location prefix in its message", async () => {
    const h = await play(`scene start\n  A\n  B {error("boom")}\n  C\nend\n`);
    h.game.continue();
    for (const { message } of runtimeErrors(h.messages)) {
      expect(message).not.toMatch(/^RUNTIME (ERROR|WARNING):/);
    }
    expect(runtimeErrors(h.messages)).toHaveLength(1);
  });
});
