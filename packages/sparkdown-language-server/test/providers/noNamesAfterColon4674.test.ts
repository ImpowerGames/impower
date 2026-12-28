import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { beforeAll, describe, expect, test } from "vitest";
import { compileProject, complete, labelsAt } from "./completionHarness";

const scene = (...lines: string[]) => `define character.mia_night {
  name = "MIA_NIGHT"
}

scene start
  MIA_NIGHT: Hi.
  ANNA: Hello.
  ${lines.join("\n  ")}
end
`;

describe("no name is offered after the colon of a dialogue line (I-4674)", () => {
  let program: SparkProgram;

  beforeAll(() => {
    program = compileProject(scene());
  }, 600_000);

  const offered = (line: string, trigger?: string) => labelsAt(scene(...line.split("\n")), { program, trigger });

  test.each([
    "MIA_NIGHT:@1",
    "MIA_NIGHT: @1",
    "MIA_NIGHT:   @1",
    "ANNA: @1",
    "BOB: @1",
    "Note: @1",
    "MIA_NIGHT: A@1",
    "MIA_NIGHT: Anna @1",
    "MIA_NIGHT: @1Hello",
    "MIA_NIGHT (sad): @1",
    "MIA_NIGHT [left]: @1",
    "MIA_NIGHT [left]: @1Hello",
    "MIA_NIGHT ~: @1",
    "~ MIA_NIGHT: @1",
    "MASKED MAN as mia_night: @1",
    "MIA_NIGHT:\n  @1",
    "MIA_NIGHT:\n  A@1",
    "queue\n| MIA_NIGHT: @1\nend",
    "queue\n| MIA_NIGHT: @1Hello\nend",
    "@textbox: @1",
  ])("%j offers nothing, whether a key or Ctrl+Space asks", (line) => {
    expect(offered(line)).toEqual([]);
    const typed = line[line.indexOf("@1") - 1]!;
    if (typed !== "\n") expect(offered(line, typed)).toEqual([]);
  });

  test.each([
    ["MI@1", "MIA_NIGHT"],
    ["A@1", "ANNA"],
    ["MI@1: Hello", "MIA_NIGHT"],
    ["MASKED MAN as @1: Hello", "mia_night"],
    ["@@1", "dialogue"],
    ["@textbox @1: Hello", "dialogue"],
  ])("%j, where a name is written, still offers %s", (line, name) => {
    expect(offered(line)).toContain(name);
  });

  test.each([
    ["MIA_NIGHT: [[@1", "show"],
    ["MIA_NIGHT: [[show @1]]", "portrait"],
    ["MIA_NIGHT: ((@1", "play"],
    ["MIA_NIGHT: {@1", "mia_night"],
    ["MIA_NIGHT: <@1", "b"],
    ["MIA_NIGHT: -> @1", "start"],
  ])("%j in the dialogue still offers %s", (line, label) => {
    expect(offered(line, line[line.indexOf("@1") - 1])).toContain(label);
  });

  test("a name accepted before its colon is written as the speaker", () => {
    const { items } = complete(scene("MI@1"), { program });
    const item = items.find(({ label }) => label === "MIA_NIGHT");
    expect(item?.insertText ?? item?.textEdit?.newText).toBe("MIA_NIGHT: ");
  });
});
