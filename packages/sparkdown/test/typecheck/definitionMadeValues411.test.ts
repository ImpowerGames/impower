import { describe, expect, test, vi } from "vitest";
import { check, extended, lines, missing } from "./undeclaredPropertyReports";

vi.setConfig({ testTimeout: 60000 });

const KINDS = `---
typecheck: strict
---
define item {
  sharpness = 1
  uses = 3
}
define tool {
  length = 1
}
`;
const STORY = "scene start\n  Hello.\nend\n";

const inScene = (body: readonly string[]) => KINDS + lines("scene start", ...body.map((line) => `  & ${line}`), "  Hello.", "end");
const inDefinition = (type: string, body: readonly string[]) =>
  KINDS + lines("define hero {", `  go: ${type} = function()`, ...body.map((line) => `    ${line}`), "  end", "}") + STORY;

const MADE = "local s = new item()";

describe("a definition's typed function checks what `new` makes as a scene does (I-411)", () => {
  test.each<[string, string[], string[]]>([
    ["a write", [MADE, "s.weight = 2"], [extended("weight", "item")]],
    ["a read", [MADE, "local _w = s.weight"], [missing("weight", "item")]],
    ["a write and a read", [MADE, "s.weight = 2", "local _w = s.weight"], [extended("weight", "item"), missing("weight", "item")]],
    ["a read after another value", [MADE, "s = new tool()", "local _w = s.uses"], [missing("uses", "tool")]],
    ["a loop's variable", [`for _, s in { new item() } do s.weight = 1 end`], [extended("weight", "item")]],
    ["properties it has", [MADE, "s.uses = 2", "local _w = s.sharpness"], []],
    ["properties it has after another value", [MADE, "s = new tool()", "s.length = 2"], []],
    ["a list given another kind", ["local l = { new item() }", "l[2] = new tool()", "local _w = l[1].length"], []],
  ])("%s", async (_, body, reports) => {
    expect(await check(inScene(body))).toEqual(reports);
    expect(await check(inDefinition("any", body))).toEqual(reports);
    expect(await check(inDefinition("() -> ()", body))).toEqual(reports);
  });
});

describe("a typed definition in a function or a scene knows the locals around it (I-411)", () => {
  const inFunction = (key: string) =>
    KINDS + lines("function _make()", `  ${MADE}`, "  define foe {", `    go: () -> any = function() return s.${key} end`, `    size: any = s.${key}`, "  }", "end") + STORY;

  test("a function's local that holds a made value", async () => {
    expect(await check(inFunction("weight"))).toEqual([missing("weight", "item"), missing("weight", "item")]);
    expect(await check(inFunction("uses"))).toEqual([]);
  });

  test.each(["", ": any"])("a local that a choice assigns is not reported after that choice, with `size%s`", async (type) => {
    const source =
      KINDS +
      lines(
        "scene start",
        `  & ${MADE}`,
        "  choose",
        "    * One",
        "      & s = new tool()",
        `      & define one { size${type} = s.sharpness }`,
        "    * Two",
        `      & define two { size${type} = s.sharpness, go${type} = function() return s.sharpness end }`,
        "      Hello.",
        "  then",
        `    & define three { size${type} = s.sharpness }`,
        "    Bye.",
        "  end",
        `  & define four { size${type} = s.sharpness }`,
        "  Hello.",
        "end",
      );
    expect(await check(source)).toEqual([missing("sharpness", "tool")]);
  });
});
