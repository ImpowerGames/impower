import { describe, expect, test } from "vitest";
import { compileProgram } from "../harness/compileProgram";
import { gameUnderTest } from "../harness/gameUnderTest";
import { createHarness } from "../ui/harness/uiTestHarness";

const CHECK = [
  "function check()",
  '  warn("w1")',
  '  print("p1")',
  '  print("p2")',
  '  warn("w2")',
  '  warn("w3")',
  '  print("p3")',
  '  warn("w4")',
  "end",
  "",
];

const IN_ORDER = ["w1:1", "p1:2", "p2:3", "w2:4", "w3:5", "p3:6", "w4:7"];

const written = (message: any) =>
  message.method === "game/printed" || message.method === "game/runtimeError"
    ? [`${message.params.message}:${message.params.location.range.start.line}`]
    : [];

const gameOf = (lines: string[]) => {
  const game = gameUnderTest({
    program: compileProgram(lines.join("\n"), { seedBuiltinsIntoStory: true }),
    now: () => 0,
    setTimeout: (() => 0) as never,
    resolve: (path: string) => path,
    fetch: async () => "",
    log: () => {},
  } as never);
  const sent: string[] = [];
  for (const method of ["game/printed", "game/runtimeError"]) {
    game.connection.outgoing.addListener(method, (message: any) => {
      sent.push(...written(message));
    });
  }
  return { game, sent };
};

describe("what a story prints and warns about", () => {
  test.each([
    ["on lines of the script", "  & check()"],
    ["in a displayed line", "  Then {check()}."],
  ])("is reported in the order the story produced it, each once: %s", (_, line) => {
    const { game, sent } = gameOf([
      ...CHECK,
      "scene start",
      "  Before.",
      line,
      "  After.",
      '  & warn("last")',
      "  Bye.",
      "end",
      "",
    ]);
    game.start();
    for (let i = 0; i < 8 && !sent.some((entry) => entry.startsWith("last")); i += 1) {
      game.clickedToContinue();
    }
    expect(sent).toEqual([...IN_ORDER, `last:${CHECK.length + 4}`]);
  });

  test("is reported in order while the debugger steps through it", () => {
    const { game, sent } = gameOf([
      ...CHECK,
      "scene start",
      "  Before.",
      "  & check()",
      "  After.",
      "end",
      "",
    ]);
    game.start();
    for (let i = 0; i < 40 && sent.length < IN_ORDER.length; i += 1) {
      game.step("in");
    }
    expect(sent).toEqual(IN_ORDER);
  });

  test("is reported in order when a button's handler produced it", async () => {
    const h = createHarness(
      [
        ...CHECK,
        "layout hud {",
        '  button.primary "Go" @click=check',
        "}",
        "",
        "scene start",
        "  Before.",
        "  After.",
        "end",
        "",
      ].join("\n"),
      0,
      { reactive: true },
    );
    await h.ready;
    h.game.start();
    const button = h.observedElementIds().at(-1)!;
    h.reset();
    h.emitEvent("click", button);
    h.emitEvent("click", button);
    expect(h.messages.flatMap(written)).toEqual([...IN_ORDER, ...IN_ORDER]);
  });
});
