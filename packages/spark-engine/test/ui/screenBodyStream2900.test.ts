import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import { Game } from "../../src/game/core/classes/Game";
import type { StreamEntry } from "../../src/game/modules/ui/types/StreamState";

const MAIN = "file:///local/main.sd";

const story = (screen: string, layout: string) => `define BUNNY as character with
  name = "BUNNY"
end

screen inbox {
${screen}
  slot
}
layout phone in inbox { ${layout} }

scene start
  [[open phone]]
  BUNNY: hello
end
`;

const SCREEN_BODY = story("  stream { dialogue.bubble { text } }", "decoration");
const IN_LAYOUT = story("", "thread { stream { dialogue.bubble { text } } }");

function compile(source: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: MAIN, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" },
    ] as never,
    seedBuiltinsIntoStory: true,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }) as unknown as { program: SparkProgram };
}

function play(source: string) {
  const game = new Game({
    now: () => 0,
    setTimeout: (() => 0) as never,
    resolve: (path: string) => path,
    fetch: async () => "",
    log: () => {},
    program: compile(source).program,
  } as never);
  game.start();
  for (let i = 0; i < 12 && (game.story.currentText ?? "").trim() !== "hello"; i += 1) {
    game.clickedToContinue();
  }
  expect((game.story.currentText ?? "").trim()).toBe("hello");
  const said = (entry: StreamEntry) => (entry.text["dialogue"] ?? []).map((event) => event.text).join("");
  return {
    entries: () => (game.module.ui.streams.entries("phone") as StreamEntry[]).map(said),
    holds: () => game.module.ui.layoutHolds("phone", ["dialogue"]),
  };
}

describe("a stream written in a screen's body (#2900)", () => {
  test("a stream inside the layout makes an entry for the line", () => {
    const h = play(IN_LAYOUT);
    expect(h.entries()).toEqual(["hello"]);
  });

  test("a layout of the screen does not count as holding the lines a screen-body stream names", () => {
    const h = play(SCREEN_BODY);
    expect(h.entries()).toEqual([]);
    expect(h.holds()).toBe(false);
  });

  const belongs = (source: string) =>
    Object.values((compile(source).program as any).diagnostics ?? {})
      .flat()
      .filter((d: any) => String(d.message?.value ?? d.message).includes("belongs in a layout")) as any[];

  test("the editor reports that a stream belongs in a layout, at the stream's name", () => {
    const found = belongs(SCREEN_BODY);
    expect(found.map((d) => String(d.message?.value ?? d.message))).toEqual([
      "A stream belongs in a layout. A screen's body is shared by its layouts, so a stream here shows no lines.",
    ]);
    const line = SCREEN_BODY.split("\n").findIndex((l) => l.includes("stream {"));
    expect(found[0].range.start).toEqual({ line, character: 2 });
    expect(found[0].range.end).toEqual({ line, character: 8 });
  });

  test("a cast in a screen's body, also inside a branch, is reported once", () => {
    const source = story("  if true then\n    cast { portrait { image } }\n  end", "decoration");
    expect(belongs(source).map((d) => String(d.message?.value ?? d.message))).toEqual([
      "A cast belongs in a layout. A screen's body is shared by its layouts, so a cast here shows no pictures or names.",
    ]);
  });

  test("a stream in a layout of the screen is not reported", () => {
    expect(belongs(IN_LAYOUT)).toEqual([]);
  });
});
