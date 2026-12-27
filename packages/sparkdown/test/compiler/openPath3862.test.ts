import { describe, expect, test } from "vitest";
import { createSparkdownParser } from "../../src/compiler/syntax/parser";
import { canonicalDirective } from "../../src/display/storyParts";
import { MAIN_URI, programCompiler } from "../program/programHarness";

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
      return `${d.severity === 1 ? "error" : "warning"} ${word}: ${d.message.value ?? d.message}`;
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
    ["[[open menu to 3]]", "error to 3: `to` should be followed by the name of a layout that shows inside `menu`, as `[[open menu to settings]]`"],
    ["[[open menu to]]", "error to: `to` should be followed by the name of a layout that shows inside `menu`, as `[[open menu to settings]]`"],
    ["[[close menu to settings]]", "error to settings: `close` takes no `to`: it closes the whole layout, as `[[close menu]]`"],
    ["[[clear textstream to settings]]", "error to settings: `clear` takes no `to`: it clears the layout wherever it shows, as `[[clear textstream]]`"],
    ["[[open menu to hud]]", "warning hud: `menu` does not list `hud` in its slot"],
    ["[[open menu to attic]]", "warning attic: Cannot find layout named `attic`"],
    ["[[open menu to settings to hud]]", "warning hud: `settings` does not list `hud` in its slot"],
    [
      "[[open menu settings]]",
      "error settings: `settings` is not a clause. To open a layout inside `menu`, write `to` before its name: `[[open menu to settings]]`",
    ],
    ...["[[open menu in settings]]", "[[open settings in menu]]"].map((line) => [
      line,
      "error in: `in` is not a clause. To open a layout inside another, write the outer one first and then `to`, as `[[open menu to settings]]`",
      ...(line.includes("open settings") ? ["warning settings: `settings` shows inside `menu`: open it by its path, as `[[open menu to settings]]`"] : []),
    ]),
    ["[[close menu settings]]", "error settings: `settings` is not a clause: `close` takes one layout."],
    ["[[open menu mia:happy]]", "error mia:happy: `mia:happy` is not a clause."],
    ["[[open menu 3]]", "error 3: Invalid syntax"],
    ["[[open menu to settings extra]]", "error extra: `extra` is not a clause."],
    [
      "[[open menu using fade to settings]]",
      "error to settings: `to` comes right after the layout it opens inside, before the line's other words\n> e.g. `[[open menu to settings]]`",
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
    expect(reported(LINE)).toContain("warning navigate: Cannot find image named `navigate`");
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
