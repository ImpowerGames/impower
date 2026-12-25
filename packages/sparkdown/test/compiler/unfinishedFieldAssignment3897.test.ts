import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import grammar from "../../language/sparkdown.language-grammar.json";
import type { RecordingContext } from "../corpus/recordedStory";
import { compileScript, recordedScript, storyBeats } from "../program/programHarness";
import { editAndReparse } from "../incremental/incremental";
import { treeScopes, vscodeScopes } from "../textmate-conformance/engineScopes";

const extensionGrammar = JSON.parse(
  readFileSync(new URL("../../../../vscode-sparkdown/language/sparkdown.language-grammar.json", import.meta.url), "utf8"),
);

const STORY = "\nscene start\n  The end.\nend\n";

function compile(source: string) {
  const { program } = compileScript(`${source}${STORY}`);
  const errors = Object.values(program.diagnostics ?? {})
    .flat()
    .filter((d) => d.severity === 1)
    .map((d) => `${d.range.start.line}:${d.range.start.character} ${typeof d.message === "string" ? d.message : d.message.value}`);
  return { context: program.context as any, errors };
}

const missing = (line: number, character: number, got: string) =>
  `${line}:${character} Expected identifier when parsing expression, got '${got}'`;

const CONFIG_KINDS = ["style", "animation", "theme", "framing", "morph"];

const KEYS: [key: string, equalsAt: number][] = [
  ["color", 8],
  ["declare color", 16],
  [`["color"]`, 12],
  ["(color)", 10],
  ["repeat", 9],
];

const GAPS = ["\n  ", " \n  ", "\n\n  ", " -- note\n  ", "\n  -- note\n  ", "\n"];

describe("an unfinished `key =` before another field (I-3897)", () => {
  test("above a parenthesised block in an animation's keyframes", () => {
    const { context, errors } = compile(
      `define animation.zz {\n  keyframes {\n    easing =\n    (from) { opacity = "0" }\n    (to) { opacity = "1" }\n  }\n}\n`,
    );
    expect(errors).toEqual([missing(2, 11, "(")]);
    expect(context.animation.zz.keyframes).toEqual([
      { opacity: 0, offset: 0 },
      { opacity: 1, offset: 1 },
    ]);
  });

  test("above a parenthesised block nested in a style", () => {
    const { context, errors } = compile(`define style.zz {\n  text {\n    color =\n    (> text) { opacity = 1 }\n  }\n}\n`);
    expect(errors).toEqual([missing(2, 10, "(")]);
    expect(context.style.zz.text).toEqual({ "> text": { opacity: "1" } });
  });

  test.each(CONFIG_KINDS)("in a %s, above each form of block", (kind) => {
    for (const [block, key, got] of [
      ["(part) { a = 1 }", "part", "("],
      ["part { a = 1 }", "part", "part"],
      [`["part"] { a = 1 }`, "part", "["],
    ] as const) {
      const { context, errors } = compile(`define ${kind}.zz {\n  color =\n  ${block}\n}\n`);
      expect(errors, block).toContain(missing(1, 8, got));
      expect(Object.keys(context[kind].zz[key]), block).toEqual(["a"]);
    }
  });

  test.each(["style.zz", "item.zz"])("in %s, a field on the next line is kept", (name) => {
    const declared = name === "item.zz" ? "define item { color = 1 }\n" : "";
    const line = declared ? 2 : 1;
    const [kind] = name.split(".");
    const seven = kind === "style" ? "7" : 7;
    for (const [field, value] of [["other = 7", seven], [`["other"] = 7`, seven], ["(other) = 7", seven], ["other { a = 7 }", { a: seven }], ["(other) { a = 7 }", { a: seven }]] as const) {
      const { context, errors } = compile(`${declared}define ${name} {\n  color =\n  ${field}\n}\n`);
      expect(errors, field).toEqual([missing(line, 8, field.startsWith("other") ? "other" : field[0]!)]);
      expect(context[kind!].zz.other, field).toEqual(value);
    }
  });

  test.each(KEYS)("each form of key reports it: %s", (key, equalsAt) => {
    const { context, errors } = compile(`define style.zz {\n  ${key} =\n  (> text) { opacity = 1 }\n}\n`);
    expect(errors).toEqual([missing(1, equalsAt, "(")]);
    expect(context.style.zz["> text"]).toEqual({ opacity: "1" });
  });

  test("two unfinished assignments in a row are both reported", () => {
    const { context, errors } = compile(`define style.zz {\n  color =\n  width =\n  height = 1\n}\n`);
    expect(errors).toEqual([missing(1, 8, "width"), missing(2, 8, "height")]);
    expect(context.style.zz.height).toBe("1");
  });

  test.each(["style.zz", "item"])("in %s, above `...` or a separator", (name) => {
    for (const [next, got] of [["...", "."], [", other = 1", ","], ["; other = 1", ";"]] as const) {
      const { errors } = compile(`define ${name} {\n  color =\n  ${next}\n}\n`);
      expect(errors, next).toEqual([missing(1, 8, got)]);
    }
  });

  test.each([["style.zz", "a.b = 1"], ["style.zz", "a[1] = 1"], ["item", "a.b = 1"]])("in %s, above `%s`, whose name is not its value", (name, next) => {
    const { context, errors } = compile(`define ${name} {\n  color =\n  ${next}\n  after = 2\n}\n`);
    expect(errors).toEqual([missing(1, 8, "a")]);
    const fields = name === "item" ? context.item.$default : context.style.zz;
    expect(fields.color).toBeUndefined();
    expect(String(fields.after)).toBe("2");
  });

  test("the `...` under it still opens the type", () => {
    const warnings = (mark: string) => {
      const { program } = compileScript(`define item {\n  size = 1\n  color =\n  ${mark}\n}\ndefine item.zz {\n  extra = 1\n}\n${STORY}`);
      return Object.values(program.diagnostics ?? {}).flat().filter((d) => d.severity === 2);
    };
    expect(warnings("")).toHaveLength(1);
    expect(warnings("...")).toEqual([]);
  });

  test("a field after another's value and comment is kept and reported as unseparated", () => {
    const { context, errors } = compile(`define style.zz {\n  color = 1 --[[ x ]] width = 2\n}\n`);
    expect(errors).toEqual(["1:22 Put `,` or `;` between fields written on the same line."]);
    expect(context.style.zz).toMatchObject({ color: "1", width: "2" });
  });
});

const IN_A_FUNCTION: [next: string, shown: string, value: string, got: string][] = [
  ["other = READ", "thing.other", "7", "other"],
  ["(other) = READ", "thing.other", "7", "("],
  ["[key] = READ", "thing.other", "7", "["],
  ["other { a = READ }", "thing.other.a", "7", "other"],
  ["a.b = READ", "a.b", "0", "a"],
  [", other = READ", "thing.other", "7", ","],
  ["...", "thing.other", "nil", "."],
];

describe("an unfinished `key =` in a define written in a function (I-3897, I-1437)", () => {
  const play = (read: string, next: string, shown: string, context: RecordingContext) => {
    const source = [
      `function outer(${read})`,
      '  local key = "other"',
      "  local a = { b = 0 }",
      "  define thing {",
      `    first = ${read}`,
      "    color =",
      `    ${next.replace("READ", read)}`,
      `    last = ${read}`,
      "  }",
      `  return tostring(thing.first) .. " " .. tostring(thing.color) .. " " .. tostring(${shown}) .. " " .. tostring(thing.last) .. a.b .. #key`,
      "end",
      "scene start",
      "  Got {outer(7)}.",
      "end",
      "",
    ].join("\n");
    const { program } = compileScript(source);
    const reports = Object.values(program.diagnostics ?? {})
      .flat()
      .map((d) => `${d.range.start.line}:${d.range.start.character} ${typeof d.message === "string" ? d.message : d.message.value}`);
    return { reports, texts: storyBeats(recordedScript(source, context)).beats.map((beat) => beat.text.trim()) };
  };

  for (const [name, read] of [["its `...`", "..."], ["a local", "v"]] as const) {
    for (const [next, shown, value, got] of IN_A_FUNCTION) {
      test(`above \`${next}\` is reported, and the other fields that read ${name} keep their values`, (context) => {
        const { reports, texts } = play(read, next, shown, context);
        expect(reports).toEqual([missing(5, 10, got)]);
        expect(texts).toEqual([`Got 7 nil ${value} 705.`]);
      });
    }
  }
});

describe("a value on the line after its `=` is still the field's value (I-3897)", () => {
  test.each([
    [`"red"`, "red"],
    ["5", 5],
    ["-5", -5],
    ["(1 + 2) * 3", 9],
    ["1 +\n    2", 3],
    ["{ a = 1 }", { a: 1 }],
    ["{\n    a = 1,\n  }", { a: 1 }],
    ["[[red]]", "red"],
    ["layer.self", { $type: "layer", $name: "self" }],
  ])("%s", (value, expected) => {
    for (const gap of GAPS) {
      const { context, errors } = compile(`define animation.zz {\n  color =${gap}${value}\n  after = 2\n}\n`);
      expect(errors, gap).toEqual([]);
      expect(context.animation.zz.color, gap).toEqual(expected);
      expect(context.animation.zz.after, gap).toBe(2);
    }
  });

  test("a name", () => {
    const { context, errors } = compile(`define item { color = 1 }\ndefine item.zz {\n  color =\n  layer\n  after = 2\n}\n`);
    expect(errors).toEqual([]);
    expect(context.item.zz.after).toBe(2);
  });
});

const TREES = [
  `define style.zz {\n  color =\n  (> text) { opacity = 1 }\n  after = 2\n}\n`,
  `define style.zz {\n  color =\n  ["> text"] { opacity = 1 }\n  after = 2\n}\n`,
  `define item.zz {\n  color = -- note\n\n  other = 1\n  after = 2\n}\n`,
  `define item.zz {\n  t {\n    ["color"] =\n    text { a = 1 }\n  }\n}\n`,
  `define item.zz {\n  color --[[ c ]] = --[[ d ]]\n  other: 1\n  after += 2\n}\n`,
  `define theme.zz {\n  (color) =\n  "red"\n  after = 2\n}\n`,
];

describe("the tree where a field's value is missing (I-3897)", () => {
  test.each(TREES)("both engines give the same scopes: %j", async (source) => {
    expect(treeScopes(grammar, source)).toEqual(await vscodeScopes(extensionGrammar, source));
  });

  test.each(TREES)("a value typed and deleted again parses as a fresh parse does: %j", (source) => {
    const from = source.indexOf("=") + 1;
    for (const value of [" ", ` "red"`, " 1", " {", " ("]) {
      const typed = editAndReparse(source, { from, to: from, insert: value });
      expect(typed.diff).toBe("");
      const deleted = editAndReparse(typed.newText, { from, to: from + value.length, insert: "" });
      expect(deleted.diff).toBe("");
      expect(deleted.newText).toBe(source);
    }
  });

  test("a line with a compound operator is not the value of the unfinished field above it", () => {
    const top = compile(`define style.zz {\n  color =\n  other += 1\n  after = 2\n}\n`);
    const compound = "Nothing is set here, because only `=` sets a property. Write `other = …`.";
    expect(top.errors).toEqual([missing(1, 8, "other"), `2:8 ${compound}`]);
    expect(top.context.style.zz.color).toBeUndefined();
    expect(top.context.style.zz.after).toBe("2");
    const nested = compile(`define style.zz {\n  text {\n    color =\n    other += 1\n    after = 2\n  }\n}\n`);
    expect(nested.errors).toEqual([missing(2, 10, "other"), `3:10 ${compound}`]);
    expect(nested.context.style.zz.text).toEqual({ after: "2" });
  });
});
