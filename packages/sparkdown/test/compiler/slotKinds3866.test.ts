import { describe, expect, test } from "vitest";
import { MAIN_URI, programCompiler, programSession } from "../program/programHarness";
import { coded, reportText } from "../reportText";

const reported = (program: any, text: string): string[] => {
  const lines = text.split("\n");
  return Object.values<any[]>(program.diagnostics ?? {})
    .flat()
    .map(({ code, data, range: { start, end }, severity, message }) => {
      const word = lines[start.line]!.slice(start.character, end.character);
      return `${severity === 1 ? "error" : "warning"} ${start.line}:${word}: ${reportText({ code, message, data })}`;
    });
};

const reports = (text: string): string[] => reported(programCompiler({ [MAIN_URI]: text }).compile().program, text);

const BOX = (list: string) => `replace layout textbox {
  slot { ${list} }
}
`;

const LISTS = (first: string, second: string) => `layout letter {
  slot { ${first} }
}

layout phone {
  slot { ${second} }
}

layout note {
  memo #clear { text }
}

layout page {
  text "Page"
}

layout tray {
  text "Tray"
}

scene start
  @note: Hello.
end
`;

const WRITTEN = (written: string) => `${LISTS("status", "status")}
layout status {
  status_part { text }
}

scene later
  Battery ${written}
end
`;

const twice = (kind: string, text = "a line") =>
  coded(text === "a menu" ? "slot-kind-of-menu" : "slot-kind", { layout: kind, paths: "`letter`", path_last: "phone", directive: `[[open letter to ${kind}]]` });

describe("a kind of text whose layout is listed in several places, none under `textbox`, is reported at each (I-3866)", () => {
  const LAYOUTS = LISTS("dialogue", "dialogue");

  test("the built-in kinds", () => {
    const text = `${BOX("action")}\n${LAYOUTS}`;
    expect(reports(text)).toEqual([`warning 5:dialogue: ${twice("dialogue")}`, `warning 9:dialogue: ${twice("dialogue")}`]);
  });

  test("a kind of the project's own that a line writes to", () => {
    expect(reports(LISTS("note", "note"))).toEqual([`warning 1:note: ${twice("note")}`, `warning 5:note: ${twice("note")}`]);
  });

  test("a kind that a line and a write both go to", () => {
    const text = `${WRITTEN("(write status 80%)")}\nscene last\n  @status: Full.\nend\n`;
    expect(reports(text)).toEqual([`warning 1:status: ${twice("status")}`, `warning 5:status: ${twice("status")}`]);
  });

  test("the reports leave with the line that wrote to it and come back with it, while a write stays", () => {
    const session = programSession(`${WRITTEN("(write status 80%)")}\nscene last\n  @status: Full.\nend\n`);
    const both = [`warning 1:status: ${twice("status")}`, `warning 5:status: ${twice("status")}`];
    expect(reported(session.program, session.text)).toEqual(both);
    session.edit("@status: Full.", "Full.");
    expect(reported(session.program, session.text)).toEqual([]);
    session.edit("\n  Full.", "\n  @status: Full.");
    expect(reported(session.program, session.text)).toEqual(both);
  });

  test("the menu's layout", () => {
    expect(reports(LISTS("choices", "choices"))).toEqual([
      `warning 1:choices: ${twice("choices", "a menu")}`,
      `warning 5:choices: ${twice("choices", "a menu")}`,
    ]);
  });

  test.each([
    ["the text box lists it too", LAYOUTS],
    ["it is listed once", `${BOX("action")}\n${LISTS("dialogue", "page")}`],
    ["no line goes to it", LISTS("page", "page")],
    ["only a write goes to it", WRITTEN("(write status 80%)")],
    ["only an erase goes to it", WRITTEN("(erase status)")],
  ])("nothing is reported where %s", (_, text) => {
    expect(reports(text)).toEqual([]);
  });

  test("a line to a layout that no line opens is reported on the line alone", () => {
    const text = LISTS("textstream", "textstream").replace("@note:", "@textstream:");
    const { program } = programCompiler({ [MAIN_URI]: text }).compile();
    const marks = Object.values<any[]>((program as any).diagnostics ?? {}).flat();
    expect(marks.map(({ code, data, range }) => [code, data.values, range.start.line])).toEqual([
      ["undeclared-line-target", { target: "textstream" }, 21],
    ]);
  });
});

describe("a name in `layouts_initial` that shows inside another layout is reported on the name (I-3866)", () => {
  const story = (initial: string) => `override config.ui {
  layouts_initial = { ${initial} }
}

${LISTS("page", "dialogue")}`;

  const inside = (name: string, outer: string) =>
    coded("initial-layout", { layout: name, layout_outer: outer });

  test.each([
    ["a kind of text", `"dialogue"`, [`warning 1:"dialogue": ${inside("dialogue", "textbox")}`]],
    ["a project's own layout among others", `"tray", "page"`, [`warning 1:"page": ${inside("page", "letter")}`]],
  ])("%s", (_, initial, expected) => {
    expect(reports(story(initial))).toEqual(expected);
  });

  test("a parenthetical written to it is off screen, as the layout stays closed", () => {
    const text = (list: string) =>
      story(`"page"`)
        .replace('text "Page"', "speakerparen { text }")
        .replace("slot { page }", list)
        .replace("@note: Hello.", "Rain (softly) falls.")
        .concat('\noverride config.interpreter {\n  fallbacks = { layer = "portrait", channel = "sound", text = "speakerparen" }\n}\n');
    expect(reports(text("slot { tray }"))).toEqual([]);
    expect(reports(text("slot { page }")).join()).toContain(`${coded("write-outside-layout", { target: "speakerparen", layout: "action" })}`);
  });

  test.each([
    ["the text box", `"textbox"`],
    ["the text page", `"textstream"`],
    ["layouts of the project's own that no list names", `"tray", "letter"`],
    ["no layout", ""],
  ])("nothing is reported for %s", (_, initial) => {
    expect(reports(story(initial))).toEqual([]);
  });
});
