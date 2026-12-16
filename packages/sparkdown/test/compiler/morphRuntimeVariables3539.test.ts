import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

const URI = "file:///main.sd";

function morphMessages(text: string): string[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: `${text}\nscene start\nend\n`, version: 1, languageId: "sparkdown" },
    ],
  } as any);
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  return (program.diagnostics?.[URI] ?? [])
    .filter((d) => d.code === "morph")
    .map((d) => (typeof d.message === "string" ? d.message : d.message.value))
    .sort();
}

const replay = (chance: string) => `const c = 0.25 + 0.25
define morph.blink {
  replay {
    chance = ${chance}
  }
}`;

const timing = (min: string, max: string) => `const m = 1 + 1
define morph.blink {
  timing {
    iteration_delay_min = ${min}
    iteration_delay_max = ${max}
  }
}`;

const replayList = (chance: string) => `const c = 0.25 + 0.25
define morph.blink {
  replay {
    { chance = ${chance} }
  }
}`;

describe("morph fields the runtime reads, written as variables (#3539)", () => {
  test("a replay `chance` written as a variable counts as written", () => {
    expect(morphMessages(replay("c"))).toEqual(morphMessages(replay("0.5")));
  });

  test("a replay entry's `chance` written as a variable counts as written", () => {
    expect(morphMessages(replayList("c"))).toEqual(morphMessages(replayList("0.5")));
  });

  test("`iteration_delay_max` written as a variable pairs with `iteration_delay_min`", () => {
    expect(morphMessages(timing("1", "m"))).toEqual(morphMessages(timing("1", "2")));
  });

  test("`iteration_delay_min` written as a variable pairs with `iteration_delay_max`", () => {
    expect(morphMessages(timing("m", "3"))).toEqual(morphMessages(timing("1", "3")));
  });

  test("a replay block with no `chance` is still reported", () => {
    expect(morphMessages(replay("c").replace("    chance = c\n", "    to = 50%\n"))).toContain(
      "This `replay` block needs a `chance`: how likely each replay is, such as `chance = \"50%\"`.",
    );
  });
});
