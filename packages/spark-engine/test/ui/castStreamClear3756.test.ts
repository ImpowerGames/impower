import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { beatText } from "@impower/sparkdown/test/vmReads";
import { vmBackendUnderTest } from "@impower/sparkdown/test/vmUnderTest";
import type { Game } from "../../src/game/core/classes/Game";
import type { CastEntry } from "../../src/game/modules/ui/types/CastState";
import { gameUnderTest } from "../harness/gameUnderTest";
import { coordinator, tick } from "./harness/reactiveDrivers";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const MAIN = "file:///local/main.sd";

const PICTURES = ["mia@happy", "sam@calm"].map((name) => ({
  uri: `file:///${name}.png`,
  type: "image",
  name,
  ext: "png",
  src: `https://example.com/${name}.png`,
}));

const story = (talk: string, lines: string) => `define character.mia {
  name = "MIA"
}

define character.sam {
  name = "SAM"
}

layout main {
  stage {
    cast {
      template.actor {
        portrait #clear { image }
      }
    }
  }
}

layout talk {
${talk}
}

scene start
  [[open talk]]
${lines}
end
`;

function play(source: string) {
  const compiler = new SparkdownCompiler(vmBackendUnderTest);
  compiler.configure({
    files: [
      { uri: MAIN, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" },
      ...PICTURES,
    ] as never,
    seedBuiltinsIntoStory: true,
  });
  const game = gameUnderTest({
    now: () => 0,
    setTimeout: (() => 0) as never,
    resolve: (path: string) => path,
    fetch: async () => "",
    log: () => {},
    program: compiler.compile({ textDocument: { uri: MAIN } }).program as SparkProgram,
  } as never);
  const text = () => beatText(game.vm).trim();
  game.start();
  return {
    tapTo: (line: string) => {
      for (let i = 0; i < 16 && text() !== line; i += 1) {
        game.clickedToContinue();
      }
      expect(text()).toBe(line);
    },
    pictures: () => picturesOf(game),
  };
}

const picturesOf = (game: Game) =>
  Object.fromEntries(
    (game.module.ui.casts.entries("main") as CastEntry[]).map((entry) => {
      const last = (entry.image?.["portrait"] ?? []).at(-1);
      return [entry.speaker, last?.control === "show" ? (last.assets ?? []) : []];
    }),
  );

const EXCHANGE = `  [[mia@happy]]
  MIA: One.
  [[sam@calm]]
  SAM: Two.
  The room is quiet.
  MIA: Three.`;

describe("a cast's `#clear` picture beside a stream marked `#clear` (I-3756)", () => {
  test("stays while the entry of its line stays, and leaves at the beat the stream empties", () => {
    const h = play(story("  stream #clear { template.line #kind=dialogue { text } }", EXCHANGE));
    h.tapTo("Two.");
    expect(h.pictures()).toEqual({ mia: ["mia@happy"], sam: ["sam@calm"] });
    h.tapTo("The room is quiet.");
    expect(h.pictures()).toEqual({ mia: [], sam: [] });
  });

  test("stays over a line that goes elsewhere when the stream has no `#clear`", () => {
    const h = play(story("  stream { template.line #kind=dialogue { text } }", EXCHANGE));
    h.tapTo("The room is quiet.");
    expect(h.pictures()).toEqual({ mia: ["mia@happy"], sam: ["sam@calm"] });
  });

  test.each([
    { head: "stream", last: ["sam@calm"] },
    { head: "stream #clear", last: [] },
  ])("shown with an `#add=after` line of a `$head`, stays once that line's entry joins", ({ head, last }) => {
    const h = play(
      story(
        `  ${head} { template.line #kind=dialogue #add=after { text } }`,
        `  [[sam@calm]]
  SAM: One.
  MIA: Two.
  The room is quiet.
  The clock ticks.`,
      ),
    );
    for (const line of ["One.", "Two.", "The room is quiet."]) {
      h.tapTo(line);
      expect(h.pictures()).toEqual({ sam: ["sam@calm"] });
    }
    h.tapTo("The clock ticks.");
    expect(h.pictures()).toEqual({ sam: last });
  });

  test("shown with one stream's line of a gathered run, leaves when that stream empties and not with the other stream's next line", async () => {
    const h = createHarness(
      story(
        `  stream.left #advance=auto #clear { template.line #kind=dialogue #speaker=mia { text } }
  stream.right #advance=auto #clear { template.line #kind=dialogue #speaker=sam { text } }`,
        `  MIA: One.
  [[sam@calm]]
  SAM: Two.
  MIA: Three.`,
      ),
      0,
      { autoOpenAll: false, assets: PICTURES as never },
    );
    await h.ready;
    expect(h.errors).toEqual([]);
    h.game.context.system.previewing = undefined;
    h.game.start();
    await flushMicrotasks(10);
    const lineOf = () =>
      (coordinator(h)?._instructions?.text?.["dialogue"] ?? []).map((event: { text: string }) => event.text).join("");
    const reach = async (line: string) => {
      for (let elapsed = 0; elapsed < 20000 && lineOf() !== line; elapsed += 50) {
        await tick(h, 50);
      }
      expect(lineOf()).toBe(line);
    };
    await reach("Two.");
    expect(picturesOf(h.game)).toEqual({ sam: ["sam@calm"] });
    await reach("Three.");
    expect(picturesOf(h.game)).toEqual({ sam: [] });
  });
});
