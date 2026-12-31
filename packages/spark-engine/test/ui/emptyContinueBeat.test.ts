import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import type { ValueMap } from "@impower/sparkdown/src/vm";
import { Game } from "../../src/game/core/classes/Game";
import { createHarness } from "./harness/uiTestHarness";
import { requireChunks } from "../harness/compileProgram";
import { partsOf } from "../harness/markedParts";
import { canRun } from "@impower/sparkdown/test/vmReads";
import { gameUnderTest } from "../harness/gameUnderTest";

const DEFS = `define character.HERO {
  name = "HERO"
}

define character.VILLAIN {
  name = "VILLAIN"
}

replace layout main {
  talkbox {
    speakerinfo {
      speakername #clear {
        text
      }
    }
    content #kind=dialogue #clear {
      text
    }
    content #kind=action #clear {
      text
    }
  }
  choice.0 #clear {
    text
  }
  choice.1 #clear {
    text
  }
}
`;

const table = (fields: Record<string, string | boolean>): ValueMap => {
  const { character, text, ...rest } = fields;
  return {
    ...rest,
    ...(typeof character === "string" ? { cue: { name: partsOf(character) as unknown as ValueMap[] } } : {}),
    ...(typeof text === "string" ? { text: partsOf(text) as unknown as ValueMap[] } : {}),
  };
};

const cue = (beat: any): string =>
  ((beat?.text?.speakername ?? []) as any[])
    .map((event: any) => event.text ?? "")
    .join("");

describe("a beat of choices alone", () => {
  const inheritedCue = async (between: ValueMap[]) => {
    const harness = createHarness(`${DEFS}\n-> start\n\nscene start\n  Hi.\nend\n`);
    await harness.ready;
    const interpreter: any = harness.game.module.interpreter;
    interpreter.queue(
      [
        table({
          target: "dialogue",
          character: "HERO",
          text: "A",
          group: "main.sd#1",
          pause: true,
        }),
      ],
      [],
      partsOf("A"),
    );
    interpreter.flush();
    interpreter.queue(between, between.length ? [] : [partsOf("One")], partsOf(between.length ? "Aside." : ""));
    interpreter.flush();
    interpreter.queue(
      [
        table({
          target: "dialogue",
          character: "VILLAIN",
          text: "B",
          group: "main.sd#1",
          inherit: true,
        }),
      ],
      [],
      partsOf("B"),
    );
    return cue(interpreter.flush());
  };

  test("leaves the remembered routing for a later inherit beat", async () => {
    expect(await inheritedCue([])).toBe("HERO");
  });

  test("a beat with a table between them does not", async () => {
    expect(
      await inheritedCue([table({ target: "action", text: "Aside." })]),
    ).toBe("VILLAIN");
  });
});

const URI = "inmemory:///main.sd";

function compileSrc(src: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text: src,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  } as never);
  const result = compiler.compile({ textDocument: { uri: URI } });
  return requireChunks(result.program);
}

const SCENE = `-> start

scene start
  One.
  Pick a door.
  choose
    * Left
    * Right
  then
    Through the door.
  end
  Two.
  Last line.
end
`;

describe("a route replay", () => {
  test("takes one checkpoint per beat, and none for a continue that brings nothing", () => {
    const program = compileSrc(SCENE);
    const game = gameUnderTest({
      program: program as any,
      now: () => 0,
      setTimeout: ((fn: Function, _ms?: number, ...a: any[]) => {
        fn(...a);
        return 0;
      }) as any,
    } as any);
    const line = SCENE.split("\n").findIndex((l) => l.includes("Last line."));
    game.setStartFrom({ file: URI, line });
    const toPath = game.startAddress!;
    const route = Game.planRoute(
      game.vm,
      (program as any).chunks,
      game.routeStartOf(toPath),
      toPath,
    )!;
    expect(route).toBeTruthy();
    route.to = 2 ** 40;

    const anyGame = game as any;
    let beats = 0;
    const interpreter = anyGame.module.interpreter;
    const flush = interpreter.flush.bind(interpreter);
    interpreter.flush = () => {
      const instructions = flush();
      if (instructions) beats += 1;
      return instructions;
    };
    let checkpoints = 0;
    const checkpoint = anyGame.checkpoint.bind(anyGame);
    anyGame.checkpoint = () => {
      checkpoints += 1;
      return checkpoint();
    };
    let empty = 0;
    const run = game.vm.run.bind(game.vm);
    game.vm.run = (options) => {
      const result = run(options);
      const { stop } = result;
      const shows = stop.kind === "beat" ? stop.beat : stop.kind === "ended" ? stop.last : undefined;
      if (shows === null || (shows && shows.parts.length === 0 && shows.display.length === 0)) {
        empty += 1;
      }
      return result;
    };

    anyGame._planner.simulateRoute(route);

    expect(canRun(game.vm)).toBe(false);
    expect(empty).toBeGreaterThan(0);
    expect(beats).toBeGreaterThan(3);
    expect(checkpoints).toBe(beats);
  });
});

describe("a game", () => {
  test("shows a line before a choose block alone, and its choices after a click", () => {
    const source = `${DEFS}\n-> start\n\nscene start\n  Pick a door.\n  choose\n    * Left\n      Gone left.\n    * Right\n      Gone right.\n  end\nend\n`;
    const game = gameUnderTest({
      program: compileSrc(source) as any,
      now: () => 0,
      setTimeout: ((fn: Function, _ms?: number, ...a: any[]) => {
        fn(...a);
        return 0;
      }) as any,
    } as any);
    const interpreter = (game as any).module.interpreter;
    const flush = interpreter.flush.bind(interpreter);
    const beats: { text: string[]; choices: string[] }[] = [];
    interpreter.flush = () => {
      const instructions = flush();
      if (instructions) {
        beats.push({
          text: Object.entries(instructions.text ?? {})
            .filter(([target]) => !target.startsWith("choice"))
            .map(([, events]) =>
              (events as any[]).map((event) => event.text ?? "").join(""),
            ),
          choices: instructions.choices ?? [],
        });
      }
      return instructions;
    };

    game.start();
    game.jumpToFlow("start");
    beats.length = 0;
    game.continue();
    expect(beats).toEqual([{ text: ["Pick a door."], choices: [] }]);

    game.clickedToContinue();
    expect(beats).toHaveLength(2);
    expect(beats[1]!.text).toEqual([]);
    expect(beats[1]!.choices).toHaveLength(2);
  });
});
