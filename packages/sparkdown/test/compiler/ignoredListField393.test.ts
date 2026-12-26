import { describe, expect, test } from "vitest";
import { compileScript } from "../program/programHarness";

const CODE = "ignored-list-field";

function compile(define: string) {
  const text = `${define}\n\nscene start\n  The end.\nend\n`;
  const { program } = compileScript(text);
  const lines = text.split("\n");
  const diagnostics = Object.values(program.diagnostics ?? {})
    .flat()
    .map(({ code, severity, message, range }) => ({
      code,
      severity,
      message: typeof message === "string" ? message : message.value,
      line: lines[range.start.line]!.trim(),
      text: lines[range.start.line]!.slice(range.start.character, range.end.character),
    }));
  return {
    context: program.context as Record<string, any>,
    diagnostics,
    ignored: diagnostics
      .filter((d) => d.code === CODE)
      .map((d) => [d.severity, d.line, d.text, d.message]),
  };
}

const inList = (field: string, container: string) =>
  `\`${field}\` is ignored here. A \`${container}\` list holds only \`{ … }\` items.`;

const besidePositions = (field: string) =>
  `\`${field}\` is ignored here. A \`keyframes\` block with positions holds only positions such as \`(from)\`.`;

const animation = (keyframes: string, open = "keyframes {") =>
  `define animation.fade {\n  ${open}\n${keyframes}\n  }\n}`;

const morph = (keyframes: string, trigger: string) =>
  `define morph.shut {\n  method = "match"\n  keyframes {\n${keyframes}\n  }\n  timing { trigger = "${trigger}" }\n}`;

describe("a field written beside the items of a list block", () => {
  test("a scalar and a block beside an animation's items each warn on their own line", () => {
    const { ignored, context, diagnostics } = compile(
      animation(`    { opacity = "0" }\n    easing = "ease-in"\n    timing { duration = 1 }`),
    );
    expect(ignored).toEqual([
      [2, `easing = "ease-in"`, "easing", inList("easing", "keyframes")],
      [2, "timing { duration = 1 }", "timing", inList("timing", "keyframes")],
    ]);
    expect(diagnostics).toHaveLength(2);
    expect(context["animation"].fade.keyframes).toEqual([{ opacity: 0 }]);
  });

  test("the assigned table spelling warns the same", () => {
    const { ignored, context } = compile(
      animation(
        `    easing = "ease-in",\n    { opacity = "0" },\n    timing = { duration = 1 },`,
        "keyframes = {",
      ),
    );
    expect(ignored).toEqual([
      [2, `easing = "ease-in",`, "easing", inList("easing", "keyframes")],
      [2, "timing = { duration = 1 },", "timing", inList("timing", "keyframes")],
    ]);
    expect(context["animation"].fade.keyframes).toEqual([{ opacity: 0 }]);
  });

  test("a style's list warns the same", () => {
    const { ignored, context, diagnostics } = compile(
      `override style.card {\n  filters {\n    { blur = 1 }\n    color = "red"\n    (> text) { color = "blue" }\n  }\n}`,
    );
    expect(ignored).toEqual([
      [2, `color = "red"`, "color", inList("color", "filters")],
      [2, `(> text) { color = "blue" }`, "(> text)", inList("> text", "filters")],
    ]);
    expect(diagnostics).toHaveLength(2);
    expect(context["style"].card.filters).toEqual([{ blur: "1" }]);
  });

  test("a list with no name of its own warns without one", () => {
    const { ignored } = compile(`define style.card {\n  filters {\n    { "a", blur = 1 }\n  }\n}`);
    expect(ignored).toEqual([
      [2, `{ "a", blur = 1 }`, "blur", "`blur` is ignored here. A list holds only `{ … }` items."],
    ]);
  });

  test("a list with nothing beside it reports nothing", () => {
    expect(compile(animation(`    { opacity = "0" }\n    { opacity = "1" }`)).diagnostics).toEqual([]);
    expect(compile(`override style.card {\n  filters {\n    { blur = 1 }\n  }\n}`).diagnostics).toEqual([]);
  });

  test("a kind read as a Luau table keeps both and reports nothing", () => {
    expect(compile(`define character.hero {\n  tags = { "a", mood = "x" }\n}`).ignored).toEqual([]);
  });
});

describe("a field written beside keyframe positions", () => {
  test("a scalar warns and the keyframes are unchanged", () => {
    const { ignored, context, diagnostics } = compile(
      animation(`    (from) { opacity = "0" }\n    easing = "ease-in"\n    (to) { opacity = "1" }`),
    );
    expect(ignored).toEqual([[2, `easing = "ease-in"`, "easing", besidePositions("easing")]]);
    expect(diagnostics).toHaveLength(1);
    expect(context["animation"].fade.keyframes).toEqual([
      { opacity: 0, offset: 0 },
      { opacity: 1, offset: 1 },
    ]);
  });

  test("a block warns and the compiled value is unchanged", () => {
    const { ignored, context } = compile(
      animation(`    (from) { opacity = "0" }\n    timing { duration = 1 }\n    (to) { opacity = "1" }`),
    );
    expect(ignored).toEqual([[2, "timing { duration = 1 }", "timing", besidePositions("timing")]]);
    expect(context["animation"].fade.keyframes).toEqual([
      { from: { opacity: 0 }, timing: { duration: 1 }, to: { opacity: 1 } },
    ]);
  });

  test("positions alone report nothing", () => {
    expect(
      compile(animation(`    (from) { opacity = "0" }\n    (to) { opacity = "1" }`)).diagnostics,
    ).toEqual([]);
  });
});

describe("positions mixed with items", () => {
  test("the position keeps its one mixed error and only the scalar warns", () => {
    const { ignored, diagnostics } = compile(
      animation(`    (from) { opacity = "0" }\n    easing = "ease-in"\n    { opacity = "1" }`),
    );
    expect(ignored).toEqual([[2, `easing = "ease-in"`, "easing", inList("easing", "keyframes")]]);
    expect(diagnostics.filter((d) => d.code === "keyframes-mixed")).toHaveLength(1);
    expect(diagnostics).toHaveLength(2);
  });

  test("a position no mixed error covers warns too", () => {
    const { ignored, diagnostics } = compile(
      animation(`    (from) { opacity = "0" }\n    timing { duration = 1 }\n    { opacity = "1" }`),
    );
    expect(ignored.map(([, , , message]) => message)).toEqual([
      inList("(from)", "keyframes"),
      inList("timing", "keyframes"),
    ]);
    expect(diagnostics).toHaveLength(2);
  });
});

describe("a morph's keyframes", () => {
  const POSITIONS = `    (from) { rim { state = "a" } }\n    easing = "ease-in"\n    (to) { rim { state = "b" } }`;
  const ITEMS = `    {\n      offset = 0\n      rim { state = "a" }\n    }\n    easing = "ease-in"\n    {\n      offset = 1\n      rim { state = "b" }\n    }`;

  test("a morph that is not a change morph warns", () => {
    expect(compile(morph(POSITIONS, "appear")).ignored).toEqual([
      [2, `easing = "ease-in"`, "easing", besidePositions("easing")],
    ]);
    expect(compile(morph(ITEMS, "appear")).ignored).toEqual([
      [2, `easing = "ease-in"`, "easing", inList("easing", "keyframes")],
    ]);
  });

  test.each([
    ["positions", POSITIONS],
    ["items", ITEMS],
  ])("a change morph reports the field once, as its own error, beside %s", (_, keyframes) => {
    const found = compile(morph(keyframes, "change")).diagnostics.filter((d) =>
      d.line.startsWith("easing"),
    );
    expect(found.map((d) => [d.code, d.severity])).toEqual([["morph", 1]]);
  });
});
