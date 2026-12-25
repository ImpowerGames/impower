import { describe, expect, test } from "vitest";
import { testCompiler } from "../engineUnderTest";
import { expectIncrementalEqualsCold } from "./defineReadings";

const URI = "inmemory:///main.sd";
const STORY = "scene start\n  Hi.\nend\n";

type Report = [line: number, at: string, message: string];

function compile(define: string) {
  const compiler = testCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: define + STORY, version: 1, languageId: "sparkdown" }],
  } as never);
  const program = compiler.compile({ textDocument: { uri: URI } } as never).program;
  const lines = define.split("\n");
  const reports = (program.diagnostics?.[URI] ?? [])
    .map(({ message, range: { start, end } }): Report => {
      const text = message as string | { value: string };
      return [
        start.line,
        lines[start.line]!.slice(start.character, start.line === end.line ? end.character : undefined),
        typeof text === "string" ? text : text.value,
      ];
    })
    .sort((a, b) => a[0] - b[0]);
  return { reports, context: (program.context ?? {}) as Record<string, Record<string, Record<string, unknown>>> };
}

const missing = (key: string) => `Nothing is set here, because the \`=\` after \`${key}\` is missing. Write \`${key} = …\`.`;
const missingBlock = (label: string) => `Nothing is set here, because \`${label}\` holds a block. Write \`${label} { … }\`.`;
const undeclared = (key: string) =>
  `Cannot add property \`${key}\` to animation \`mine\`. To add it on purpose, write \`declare ${key}\`.`;

const body = (lines: string[]) => lines.map((line) => `      ${line}\n`).join("");

const KEYFRAMES: [form: string, open: string, close: string, index: number][] = [
  ["(from)", "    (from) {\n", "    }\n    (to) { opacity = 1 }\n", 0],
  ["(to)", "    (to) {\n", "    }\n    (from) { opacity = 0 }\n", 1],
  ["(50%)", "    (50%) {\n", "    }\n    (to) { opacity = 1 }\n", 0],
  ["{ … } item", "    {\n", "    }\n    { opacity = 1 }\n", 0],
];

const animation = (open: string, close: string, lines: string[]) =>
  `define animation.mine {\n  keyframes {\n${open}${body(lines)}${close}  }\n}\n`;

const inFrom = (...lines: string[]) => animation(KEYFRAMES[0]![1], KEYFRAMES[0]![2], lines);

const layers = (...lines: string[]) =>
  `define morph.mine {\n  method = "bend"\n  layers {\n${body(lines)}  }\n  keyframes { (from) { eyes { state = "open" } }; (to) { eyes { state = "closed" } } }\n}\n`;

describe.each(KEYFRAMES)("a property's name alone in a %s keyframe of an animation (I-4244)", (_form, open, close, index) => {
  const found = (...lines: string[]) => {
    const { reports, context } = compile(animation(open, close, lines));
    return { reports, keyframe: (context["animation"]?.["mine"]?.["keyframes"] as unknown[] | undefined)?.[index] };
  };

  test.each([
    ["first", ["opacity", 'color = "red"', "scale = 2"], 3],
    ["in the middle", ['color = "red"', "opacity", "scale = 2"], 4],
    ["last", ['color = "red"', "scale = 2", "opacity"], 5],
    ["before a comment", ["opacity -- soon", 'color = "red"', "scale = 2"], 3],
    ["before a comma", ['opacity, color = "red"', "scale = 2"], 3],
  ])("%s gets the only report and leaves the other fields set", (_place, lines, at) => {
    const { reports, keyframe } = found(...lines);
    expect(reports).toEqual([[at, "opacity", missing("opacity")]]);
    expect(keyframe).toMatchObject({ color: "red", scale: 2 });
  });

  test("as the only line gets the only report", () => {
    expect(found("opacity").reports).toEqual([[3, "opacity", missing("opacity")]]);
  });

  test("each of several is reported", () => {
    expect(found("opacity", "color", "scale = 2", "translate").reports).toEqual([
      [3, "opacity", missing("opacity")],
      [4, "color", missing("color")],
      [6, "translate", missing("translate")],
    ]);
  });

  test("a wrong value beside it is still reported", () => {
    expect(found("opacity", "color = nope").reports).toEqual([
      [3, "opacity", missing("opacity")],
      [4, "nope", "Cannot find variable named `nope`"],
    ]);
  });
});

describe("other names alone in a keyframe of an animation (I-4244)", () => {
  test.each(["opacty", "table", "self"])("`%s`, which is no property, is told what a line that gives it a value is told", (name) => {
    const { reports, context } = compile(inFrom(name, 'color = "red"'));
    expect(reports).toEqual([
      [3, name, missing(name)],
      [3, name, undeclared(name)],
    ]);
    expect(compile(inFrom(`${name} 0.5`, 'color = "red"')).reports).toEqual([
      [3, `${name} 0.5`, missing(name)],
      [3, name, undeclared(name)],
    ]);
    expect(context["animation"]?.["mine"]?.["keyframes"]).toMatchObject([{ color: "red" }, { opacity: 1 }]);
  });

  test.each(["opacity", "table", "string"])("`%s` with a `:` and a name after it is told that the `:` is an `=`", (name) => {
    const { reports } = compile(inFrom(`${name}: red`, "scale = 2"));
    expect(reports.filter(([, , message]) => message !== undeclared(name))).toEqual([[3, ":", "Expected '=' when parsing field, got ':'"]]);
  });

  test("a name below a line that is a value is still a property", () => {
    expect(compile(inFrom('"red"', "opacity")).reports).toContainEqual([4, "opacity", missing("opacity")]);
  });

  test("two names on one line are not offered a comma, which a keyframe has no use for", () => {
    expect(compile(inFrom("color red", "scale = 2")).reports).toEqual([[3, "color red", missing("color")]]);
  });

  test("adding and removing one matches a cold compile", () => {
    expectIncrementalEqualsCold(inFrom('color = "red"', "opacity", "scale = 2") + STORY);
  });
});

describe("a label's name alone in the `layers` of a morph (I-4244)", () => {
  const MOUTH = 'mouth { fallback = "scale" }';

  test.each([
    ["first", ["eyes", MOUTH, "brows { }"], 3],
    ["in the middle", [MOUTH, "eyes", "brows { }"], 4],
    ["last", [MOUTH, "brows { }", "eyes"], 5],
  ])("%s gets the only report, which shows a block, and leaves the other labels set", (_place, lines, at) => {
    const { reports, context } = compile(layers(...lines));
    expect(reports).toEqual([[at, "eyes", missingBlock("eyes")]]);
    expect(context["morph"]?.["mine"]?.["layers"]).toEqual({ mouth: { fallback: "scale" }, brows: {} });
  });

  test("as the only line gets the only report", () => {
    expect(compile(layers("eyes")).reports).toEqual([[3, "eyes", missingBlock("eyes")]]);
  });

  test("following the advice leaves nothing to report", () => {
    expect(compile(layers("eyes { }", MOUTH)).reports).toEqual([]);
  });

  test("each of several is reported, whatever its name", () => {
    expect(compile(layers("eyes", "blend", "table", MOUTH)).reports).toEqual([
      [3, "eyes", missingBlock("eyes")],
      [4, "blend", missingBlock("blend")],
      [5, "table", missingBlock("table")],
    ]);
  });

  test("a wrong value in a label beside it is still reported", () => {
    expect(compile(layers("eyes", "mouth { fallback = 3 }")).reports).toEqual([
      [3, "eyes", missingBlock("eyes")],
      [4, "3", expect.stringContaining("is not a `fallback`")],
    ]);
  });

  test("adding and removing one matches a cold compile", () => {
    expectIncrementalEqualsCold(layers(MOUTH, "eyes", "brows { }") + STORY);
  });
});

describe("a name alone where a list can be written stays a list entry (I-4244)", () => {
  test("an author's own kind with keyframes", () => {
    const { reports } = compile('store opacity = 1\ndefine gadget {\n  ...\n}\ndefine gadget.a {\n  keyframes { (from) { opacity, "b" } }\n  layers { opacity, "b" }\n}\n');
    expect(reports).toEqual([]);
  });
});
