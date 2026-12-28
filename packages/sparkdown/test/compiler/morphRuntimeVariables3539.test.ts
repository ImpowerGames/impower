import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { isMorphReport } from "./morphReports";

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
    .filter((d) => isMorphReport(d))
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

  test.each([
    ["delay_min = 0.5", "delay_max = d", "delay_max = 2"],
    ["delay_min = d", "delay_max = 3", "delay_min = 1"],
  ])("a replay `%s` with `%s` pairs like its literal form", (first, second, literal) => {
    const block = (a: string, b: string) => `const d = 1 + 1
define morph.blink {
  replay {
    chance = 0.5
    ${a}
    ${b}
  }
}`;
    const variableForm = block(first, second);
    const literalForm = second.includes("= d") ? block(first, literal) : block(literal, second);
    expect(morphMessages(variableForm)).toEqual(morphMessages(literalForm));
  });

  const span = (from: string, to: string) => `const t = 0.5 + 0.5
define morph.blink {
  replay {
    chance = 0.5
    from = ${from}
    to = ${to}
  }
}`;
  const turnsBack = (text: string) => morphMessages(text).filter((message) => message.includes("turns back"));

  test.each([
    ["0.9", "t"],
    ["t", "0.1"],
    ["t", "t"],
  ])("a replay `from = %s` with `to = %s` that some value of the variable satisfies is not reported", (from, to) => {
    expect(turnsBack(span(from, to))).toEqual([]);
  });

  test("a replay `from` at the end of the play is reported though `to` is a variable", () => {
    expect(turnsBack(span("1", "t"))).toEqual([
      "`replay` turns back at `to` and resumes from `from`, so `from` must be below `to`, and `from` is `1`, the end of the play.",
    ]);
  });

  test("a replay `to` at the start of the play is reported though `from` is a variable", () => {
    expect(turnsBack(span("t", "0"))).toEqual([
      "`replay` turns back at `to` and resumes from `from`, so `from` must be below `to`, and `to` is `0`, the start of the play.",
    ]);
  });

  test("a replay `delay_min` with no `delay_max` is still reported, written as a variable or a literal", () => {
    expect(morphMessages(replay("0.5").replace("    chance = 0.5\n", "    chance = 0.5\n    delay_min = c\n"))).toContain(
      "`delay_min` needs `delay_max`: the pause before a replay is drawn between the two.",
    );
    expect(morphMessages(replay("0.5").replace("    chance = 0.5\n", "    chance = 0.5\n    delay_min = 1\n"))).toContain(
      "`delay_min` needs `delay_max`: the pause before a replay is drawn between the two.",
    );
  });

  test("a replay block with no `chance` is still reported", () => {
    expect(morphMessages(replay("c").replace("    chance = c\n", "    to = 50%\n"))).toContain(
      "This `replay` block needs a `chance`: how likely each replay is, such as `chance = \"50%\"`.",
    );
  });
});
