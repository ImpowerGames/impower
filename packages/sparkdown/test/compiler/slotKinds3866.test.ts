import { describe, expect, test } from "vitest";
import { MAIN_URI, programCompiler } from "../program/programHarness";

const reported = (program: any, text: string): string[] => {
  const lines = text.split("\n");
  return Object.values<any[]>(program.diagnostics ?? {})
    .flat()
    .map(({ range: { start, end }, severity, message }) => {
      const word = lines[start.line]!.slice(start.character, end.character);
      return `${severity === 1 ? "error" : "warning"} ${start.line}:${word}: ${message.value ?? message}`;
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
  note #clear { text }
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

const twice = (kind: string, text = "a line") =>
  `\`${kind}\` is listed in \`letter\` and \`phone\`, so ${text} cannot tell which to open: list it in one, or open the one you want first, as \`[[open letter to ${kind}]]\``;

describe("a kind of text whose layout is listed in several places, none under `textbox`, is reported at each (I-3866)", () => {
  const LAYOUTS = LISTS("dialogue", "dialogue");

  test("the built-in kinds", () => {
    const text = `${BOX("action")}\n${LAYOUTS}`;
    expect(reports(text)).toEqual([`warning 5:dialogue: ${twice("dialogue")}`, `warning 9:dialogue: ${twice("dialogue")}`]);
  });

  test("a kind of the project's own that a line writes to", () => {
    expect(reports(LISTS("note", "note"))).toEqual([`warning 1:note: ${twice("note")}`, `warning 5:note: ${twice("note")}`]);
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
  ])("nothing is reported where %s", (_, text) => {
    expect(reports(text)).toEqual([]);
  });
});

describe("a name in `layouts_initial` that shows inside another layout is reported on the name (I-3866)", () => {
  const story = (initial: string) => `override config.ui {
  layouts_initial = { ${initial} }
}

${LISTS("page", "dialogue")}`;

  const inside = (name: string, outer: string) =>
    `\`${name}\` shows inside \`${outer}\`: \`layouts_initial\` names layouts that open on their own`;

  test.each([
    ["a kind of text", `"dialogue"`, [`warning 1:"dialogue": ${inside("dialogue", "textbox")}`]],
    ["a project's own layout among others", `"tray", "page"`, [`warning 1:"page": ${inside("page", "letter")}`]],
  ])("%s", (_, initial, expected) => {
    expect(reports(story(initial))).toEqual(expected);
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
