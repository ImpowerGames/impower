import { describe, expect, test } from "vitest";
import { createSparkdownParser } from "../../src/compiler/syntax/parser";
import { canonicalDirective } from "../../src/display/storyParts";
import { MAIN_URI, programCompiler } from "../program/programHarness";
import { coded, reportText } from "../reportText";

const story = (line: string) => `layout menu {
  slot { pause | settings }
}

layout pause {
  text "Paused"
}

layout settings {
  text "Settings"
}

layout hud {
  text "Score"
}

scene start
  ${line}
  Hello.
end
`;

const compile = (line: string) => programCompiler({ [MAIN_URI]: story(line) }).compile().program as any;

const directives = (line: string): any[] => compile(line).chunks.table.directives;

const reported = (line: string): string[] =>
  Object.values<any[]>(compile(line).diagnostics ?? {})
    .flat()
    .map((d) => {
      const word = story(line).split("\n")[d.range.start.line]!.slice(d.range.start.character, d.range.end.character);
      return `${d.severity === 1 ? "error" : "warning"} ${word}: ${reportText(d)}`;
    });

describe("`[[open menu to settings]]` opens a layout inside another (I-3862)", () => {
  test("compiles to an `open` of `menu` with the path to `settings` and the line's clauses", () => {
    expect(directives("[[open menu to settings using fade over 0.5]]")).toEqual([
      { kind: "layout", control: "open", target: "menu", to: ["settings"], assets: [], clauses: { using: "fade", over: 0.5 } },
    ]);
    expect(reported("[[open menu to settings using fade over 0.5]]")).toEqual([]);
  });

  test("each `to NAME` right after the target is one step of the path", () => {
    expect(directives("[[open menu to settings to hud wait]]")).toMatchObject([
      { control: "open", target: "menu", to: ["settings", "hud"], clauses: { wait: true } },
    ]);
  });

  test("an `open` with no path has none", () => {
    expect(directives("[[open menu]]")).toEqual([{ kind: "layout", control: "open", target: "menu", assets: [], clauses: {} }]);
  });

  test("the path survives the packed program, and a path that is not a list of names is refused", () => {
    const [directive] = directives("[[open menu to settings]]");
    expect(canonicalDirective(JSON.parse(JSON.stringify(directive)))).toEqual(directive);
    expect(canonicalDirective({ ...directive, to: [1] })).toBeUndefined();
    expect(canonicalDirective({ ...directive, to: "settings" })).toBeUndefined();
  });

  test.each([
    ["[[open menu to 3]]", `error to 3: ${coded("missing-inner-layout", { layout: "menu", line: "open menu to settings" })}`],
    ["[[open menu to]]", `error to: ${coded("missing-inner-layout", { layout: "menu", line: "open menu to settings" })}`],
    ["[[close menu to settings]]", `error to settings: ${coded("to-on-close", { layout: "menu" })}`],
    ["[[clear textstream to settings]]", `error to settings: ${coded("to-on-clear", { layout: "textstream" })}`],
    ["[[open menu to hud]]", `warning hud: ${coded("open-path", { layout_outer: "menu", layout: "hud" })}`],
    ["[[open menu to attic]]", `warning attic: ${coded("unresolved-name", { type: "layout", name: "attic" })}`],
    ["[[open menu to settings to hud]]", `warning hud: ${coded("open-path", { layout_outer: "settings", layout: "hud" })}`],
    [
      "[[open menu settings]]",
      `error settings: ${coded("missing-to-between-layouts", { word: "settings", layout: "menu" })}`,
    ],
    ...["[[open menu in settings]]", "[[open settings in menu]]"].map((line) => [
      line,
      `error in: ${coded("in-between-layouts")}`,
      ...(line.includes("open settings") ? [`warning settings: ${coded("listed-layout", { layout: "settings", layout_outer: "menu", directive: "[[open menu to settings]]" })}`] : []),
    ]),
    ["[[close menu settings]]", `error settings: ${coded("second-layout-name", { word: "settings", control: "close" })}`],
    ["[[open menu mia:happy]]", `error mia:happy: ${coded("unknown-clause", { word: "mia:happy" })}`],
    ["[[open menu 3]]", `error 3: ${coded("invalid-syntax")}`],
    ["[[open menu to settings extra]]", `error extra: ${coded("unknown-clause", { word: "extra" })}`],
    [
      "[[open menu using fade to settings]]",
      `error to settings: ${coded("late-layout-path", { line: "open menu to settings" })}`,
    ],
  ])("%s is reported", (line, ...reports) => {
    expect(reported(line!)).toEqual(reports);
  });

  test.each([
    "[[open menu to 3]]",
    "[[open menu to]]",
    "[[close menu to settings]]",
    "[[clear textstream to 3]]",
    "[[open menu using fade to settings]]",
  ])("%s hands the engine no `to`", (line) => {
    const [directive] = directives(line);
    expect(directive.to).toBeUndefined();
    expect(directive.clauses.to).toBeUndefined();
  });
});

describe("`navigate` is no command (I-3862)", () => {
  const command = (verb: string) => `[[${verb} menu to settings]]`;
  const LINE = command("navigate");

  test("it is reported as any unknown command is, and compiles to no layout instruction", () => {
    expect(directives(LINE).map(({ kind, control }) => ({ kind, control }))).toEqual([{ kind: "image", control: undefined }]);
    expect(reported(LINE)).toContain(`warning navigate: ${coded("unresolved-name", { type: "image", name: "navigate" })}`);
    expect(reported(LINE)).toEqual(
      reported(command("teleport")).map((report) => report.replaceAll("teleport", "navigate")),
    );
  });

  test("the grammar marks `open` as a command and `navigate` as none", () => {
    const controls = (line: string) => {
      const text = story(line);
      const found: string[] = [];
      createSparkdownParser()
        .parse(text)
        .iterate({
          enter: (node) => {
            if (node.name === "AssetCommandControl") found.push(text.slice(node.from, node.to));
          },
        });
      return found;
    };
    expect(controls(command("open"))).toEqual(["open"]);
    expect(controls(LINE)).toEqual([]);
  });
});
