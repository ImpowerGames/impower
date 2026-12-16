import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { compileSource } from "./compileSnapshot";

type StructType = "style" | "animation" | "theme" | "morph" | "layout";

function structOf(source: string, type: StructType, name: string): any {
  const entry = compileSource(source).find(
    (e) => e.block?.context?.[type]?.[name],
  );
  return entry?.block?.context?.[type]?.[name];
}

const URI = "file:///main.sd";

const NO_START = "no scene named start; the story starts in a scene named start";

interface Found {
  message: string;
  severity: number | undefined;
  line: number;
  character: number;
  text: string;
}

function diagnosticsOf(text: string): Found[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  } as any);
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  const lines = text.split("\n");
  return (program.diagnostics?.[URI] ?? []).filter((d) => (typeof d.message === "string" ? d.message : d.message.value) !== NO_START).map((d) => {
    const { start, end } = d.range;
    return {
      message: typeof d.message === "string" ? d.message : d.message.value,
      severity: d.severity,
      line: start.line,
      character: start.character,
      text:
        start.line === end.line
          ? lines[start.line]!.slice(start.character, end.character)
          : lines[start.line]!.slice(start.character),
    };
  });
}

const errorsOf = (text: string) =>
  diagnosticsOf(text).filter((d) => d.severity === 1);

const STYLE_INDENTED = `define style.button {
  cursor = "pointer"
  (&.secondary) {
    background_color = "slate_50"
  }
  (> text.label) {
    text_weight = 600
  }
  (@hovered, @pressed) {
    background_color = "sky_50"
  }
  (@screen_size(sm)) {
    width = "100%"
    (> text) {
      font_size = "12px"
    }
  }
}
`;

const STYLE_BRACED = `define style.button {
  cursor = "pointer"
  (&.secondary) { background_color = "slate_50" }
  (> text.label) { text_weight = 600 }
  (@hovered, @pressed) { background_color = "sky_50" }
  (@screen_size(sm)) {
    width = "100%"
    (> text) { font_size = "12px" }
  }
}
`;

const LIST_INDENTED = `define animation.pulse {
  keyframes {
    {
      offset = 0
      opacity = 0
    }
    {
      offset = 0.5
      opacity = 1
      transform = "scale(1.1)"
    }
    {
      offset = 1
      opacity = 0
    }
  }
  timing {
    duration = 0.4
    easing = "ease-in-out"
    iterations = "infinite"
  }
}
`;

const LIST_BRACED = `define animation.pulse {
  keyframes {
    { offset = 0, opacity = 0 }
    {
      offset = 0.5
      opacity = 1
      transform = "scale(1.1)"
    }
    { offset = 1, opacity = 0 }
  }
  timing {
    duration = 0.4
    easing = "ease-in-out"
    iterations = "infinite"
  }
}
`;

const POSITIONS_INDENTED = `define animation.fade {
  keyframes {
    (from) {
      opacity = 0
    }
    (40%) {
      opacity = 0.5
    }
    (to) {
      opacity = 1
    }
  }
  timing {
    duration = 0.4
    easing = "ease-in-out"
  }
}
`;

const POSITIONS_BRACED = `define animation.fade {
  keyframes {
    (from) { opacity = 0 }
    (40%) { opacity = 0.5 }
    (to) { opacity = 1 }
  }
  timing = {
    duration = 0.4,
    easing = "ease-in-out",
  }
}
`;

const THEME_INDENTED = `define theme.dusk {
  colors {
    primary = "red"
    surface = "#101010"
  }
  spacing {
    sm = 4
    md = 8
  }
  fonts {
    "Courier Prime"
    "serif"
  }
}
`;

const THEME_BRACED = `define theme.dusk {
  colors {
    primary = "red"
    surface = "#101010"
  }
  spacing { sm = 4, md = 8 }
  fonts { "Courier Prime", "serif" }
}
`;

describe("a brace body lowers to the struct of its multiline blocks", () => {
  test("a style with nested selectors, states and a breakpoint", () => {
    const indented = structOf(STYLE_INDENTED, "style", "button");
    expect(indented["&.secondary"]).toEqual({ "background-color": "slate_50" });
    expect(structOf(STYLE_BRACED, "style", "button")).toEqual(indented);
  });

  test("an animation whose keyframes are a list, with timing", () => {
    const indented = structOf(LIST_INDENTED, "animation", "pulse");
    expect(indented.keyframes).toHaveLength(3);
    expect(structOf(LIST_BRACED, "animation", "pulse")).toEqual(indented);
  });

  test("an animation whose keyframes use positions, with timing", () => {
    const indented = structOf(POSITIONS_INDENTED, "animation", "fade");
    expect(indented.keyframes.map((k: any) => k.offset)).toEqual([0, 0.4, 1]);
    expect(structOf(POSITIONS_BRACED, "animation", "fade")).toEqual(indented);
  });

  test("a theme", () => {
    const indented = structOf(THEME_INDENTED, "theme", "dusk");
    expect(indented.fonts).toEqual(["Courier Prime", "serif"]);
    expect(structOf(THEME_BRACED, "theme", "dusk")).toEqual(indented);
  });

  test("a selector holding `--` keeps it in the header", () => {
    const braced = `define style.t {
  (&.card--large) { opacity = 0.5 }
  (&.primary--active) {
    opacity = 1
  }
}
`;
    const indented = `define style.t {
  (&.card--large) {
    opacity = 0.5
  }
  (&.primary--active) {
    opacity = 1
  }
}
`;
    const struct = structOf(braced, "style", "t");
    expect(struct["&.card--large"]).toEqual({ opacity: "0.5" });
    expect(struct).toEqual(structOf(indented, "style", "t"));
    expect(errorsOf(braced)).toEqual([]);
    const attribute = `define style.t {
  (&[data-label=true--suffix]) { color = "red" }
}
`;
    expect(structOf(attribute, "style", "t")).toEqual(
      structOf(
        `define style.t {
  (&[data-label=true--suffix]) {
    color = "red"
  }
}
`,
        "style",
        "t",
      ),
    );
    expect(structOf(attribute, "style", "t")["&[data-label=true--suffix]"]).toEqual({
      color: "red",
    });
    const quoted = `define style.t {
  (&[data-label="x"]) { color = "red" }
  (&[data-label="true--suffix"]) { color = "green" }
  (&[data-label="a b;{"]) { color = "blue" }
}
`;
    const quotedIndented = `define style.t {
  (&[data-label="x"]) {
    color = "red"
  }
  (&[data-label="true--suffix"]) {
    color = "green"
  }
  (&[data-label="a b;{"]) {
    color = "blue"
  }
}
`;
    expect(structOf(quoted, "style", "t")).toEqual(
      structOf(quotedIndented, "style", "t"),
    );
    expect(structOf(quoted, "style", "t")['&[data-label="x"]']).toEqual({
      color: "red",
    });
    expect(errorsOf(quoted)).toEqual([]);
    const single = `define style.t {
  (&[data-label='a;b']) { opacity = 0.5 }
  (&[data-label='space ; { --'], &[data-kind="x"]) = { opacity = 0.25 }
  (> text) { text_color = "white", text_size = "24px" }
}
`;
    const singleIndented = `define style.t {
  (&[data-label='a;b']) {
    opacity = 0.5
  }
  (&[data-label='space ; { --'], &[data-kind="x"]) {
    opacity = 0.25
  }
  (> text) {
    text_color = "white"
    text_size = "24px"
  }
}
`;
    expect(structOf(single, "style", "t")).toEqual(
      structOf(singleIndented, "style", "t"),
    );
    expect(Object.keys(structOf(single, "style", "t"))).toEqual(
      expect.arrayContaining(["&[data-label='a;b']", "> text"]),
    );
    expect(errorsOf(single)).toEqual([]);
    for (const type of ["theme", "style"] as const) {
      const quotedKey = `${type} t {
  "quoted key" { v = 1 }
  "other" = { w = 2 }
}
`;
      const quotedKeyMultiline = `${type} t {
  "quoted key" {
    v = 1
  }
  "other" {
    w = 2
  }
}
`;
      expect(structOf(quotedKey, type, "t"), type).toEqual(
        structOf(quotedKeyMultiline, type, "t"),
      );
      expect(Object.keys(structOf(quotedKey, type, "t")), type).toEqual(
        expect.arrayContaining(['"quoted key"', '"other"']),
      );
      expect(errorsOf(quotedKey), type).toEqual([]);
    }
  });

  test("a block may open after a `;` on a body line", () => {
    const braced = `define animation.a {
  target = layer.self, timing {
    duration = 1
  }
}
`;
    const indented = `define animation.a {
  target = layer.self
  timing {
    duration = 1
  }
}
`;
    expect(structOf(braced, "animation", "a")).toEqual(
      structOf(indented, "animation", "a"),
    );
    expect(errorsOf(braced)).toEqual([]);
  });

  test("a brace body reports what its multiline blocks reports", () => {
    const messages = (text: string) =>
      diagnosticsOf(text).map((d) => d.message);
    for (const [indented, braced, type, name] of [
      [STYLE_INDENTED, STYLE_BRACED, "style", "button"],
      [LIST_INDENTED, LIST_BRACED, "animation", "pulse"],
      [POSITIONS_INDENTED, POSITIONS_BRACED, "animation", "fade"],
      [THEME_INDENTED, THEME_BRACED, "theme", "dusk"],
    ] as const) {
      expect(structOf(braced, type, name), braced).toEqual(
        structOf(indented, type, name),
      );
      expect(messages(braced), braced).toEqual(messages(indented));
      expect(errorsOf(braced), braced).toEqual([]);
    }
  });
});

describe("block spellings", () => {
  test.each(["theme", "style"] as const)("%s bare list values preserve embedded colons", (type) => {
    const source = `${type} t {
links {
https://example.com
12:30
asset:icon
}
}
`;
    expect(errorsOf(source)).toEqual([]);
    expect(structOf(source, type, "t").links).toEqual([
      "https://example.com", "12:30", "asset:icon",
    ]);
  });

  test("`header = { … }` lowers like `header { … }`", () => {
    const withEquals = structOf(
      `define animation.a {
  timing = { duration = 1, delay = 2 }
  keyframes = {
    (from) = { opacity = 0 }
    (to) = { opacity = 1 }
  }
}
`,
      "animation",
      "a",
    );
    const without = structOf(
      `define animation.a {
  timing { duration = 1, delay = 2 }
  keyframes {
    (from) { opacity = 0 }
    (to) { opacity = 1 }
  }
}
`,
      "animation",
      "a",
    );
    expect(withEquals).toEqual(without);
    expect(withEquals.timing).toEqual({ duration: 1, delay: 2 });
    const style = (text: string) => structOf(text, "style", "s");
    expect(style("define style.s {\n  (&.a) = { color = \"red\" }\n}\n")).toEqual(
      style("define style.s {\n  (&.a) { color = \"red\" }\n}\n"),
    );
  });

  test("a one-line block and a nested one-line block lower like their multi-line forms", () => {
    const oneLine = structOf(
      `define morph.m {
  keyframes { { offset = 0, eyes { state = "open", translate = "0 8px" } }, { offset = 1, eyes { state = "closed" } } }
  timing { duration = 1, delay = 0.5 }
}
`,
      "morph",
      "m",
    );
    const multiLine = structOf(
      `define morph.m {
  keyframes {
    {
      offset = 0
      eyes {
        state = "open"
        translate = "0 8px"
      }
    }
    {
      offset = 1
      eyes {
        state = "closed"
      }
    }
  }
  timing {
    duration = 1
    delay = 0.5
  }
}
`,
      "morph",
      "m",
    );
    expect(oneLine).toEqual(multiLine);
    expect(oneLine.keyframes[0]).toEqual({
      offset: 0,
      eyes: { state: "open", translate: "0 8px" },
    });
  });

  test("an unquoted value ends at `;` and at the block's `}`, and a quoted value may hold `{`, `}` and `;`", () => {
    const braced = `style s {
  &.a { color = red; content = "a { b } ; c"; width = 10px }
}
`;
    const style = structOf(braced, "style", "s");
    expect(style["&.a"]).toEqual({
      color: "red",
      content: "a { b } ; c",
      width: "10px",
    });
    const indented = `style s {
  &.a {
    color = red
    content = "a { b } ; c"
    width = 10px
  }
}
`;
    expect(structOf(indented, "style", "s")).toEqual(style);
    const messages = (text: string) =>
      diagnosticsOf(text).map((d) => `${d.severity} ${d.message}`);
    expect(messages(braced)).toEqual(messages(indented));
    const animation = structOf(
      `define animation.a {
  timing { easing = "steps(2; x)", duration = 3 }
}
`,
      "animation",
      "a",
    );
    expect(animation.timing).toEqual({ easing: "steps(2; x)", duration: 3 });
  });

  test("a `--` comment inside a block is not part of any value", () => {
    const animation = structOf(
      `define animation.a {
  timing {
    -- how long it plays
    duration = 3 -- seconds
    delay = 1, -- then this
  }
}
`,
      "animation",
      "a",
    );
    expect(animation.timing).toEqual({ duration: 3, delay: 1 });
  });

  test("a `--` right after a number, boolean or quoted value begins a comment, as in the multiline form", () => {
    const braced = `define theme.t {
  a { x = 1-- } ; comment
    y = true-- }
    z = "q"-- }
    w = "var(__gap)"
  }
  list { 2-- } ; comment
  }
}
`;
    const indented = `define theme.t {
  a {
    x = 1-- } ; comment
    y = true-- }
    z = "q"-- }
    w = "var(__gap)"
  }
  list {
    2-- } ; comment
  }
}
`;
    const struct = structOf(braced, "theme", "t");
    expect(struct.a).toEqual({ x: 1, y: true, z: "q", w: "var(--gap)" });
    const slashBraced = `define theme.t {
  colors {
    value = 1 -- } note
    -- a whole-line note }
    next = 2
    list { "red" -- } note
    }
  }
}
`;
    const slashIndented = `define theme.t {
  colors {
    value = 1 -- } note
    next = 2
    list {
      "red" -- } note
    }
  }
}
`;
    expect(structOf(slashBraced, "theme", "t")).toEqual(
      structOf(slashIndented, "theme", "t"),
    );
    expect(structOf(slashBraced, "theme", "t").colors).toEqual({
      value: 1,
      next: 2,
      list: ["red"],
    });
    expect(errorsOf(slashBraced)).toEqual([]);
    const literalBraced = `define theme.t {
  colors {
    a = 1 --c }
    b = "q" --c }
    c = true --c }
  }
}
`;
    const literalMultiline = `define theme.t {
  colors {
    a = 1 --c }
    b = "q" --c }
    c = true --c }
  }
}
`;
    expect(structOf(literalBraced, "theme", "t")).toEqual(
      structOf(literalMultiline, "theme", "t"),
    );
    expect(structOf(literalBraced, "theme", "t").colors).toEqual({
      a: 1,
      b: "q",
      c: true,
    });
    expect(errorsOf(literalBraced)).toEqual([]);
    expect(errorsOf(literalMultiline)).toEqual([]);
    const notLiteralBraced = `define theme.t {
  colors {
    c = "+1--c"
    d = "+1//c"
  }
}
`;
    const notLiteralIndented = `define theme.t {
  colors {
    c = "+1--c"
    d = "+1//c"
  }
}
`;
    expect(structOf(notLiteralBraced, "theme", "t")).toEqual(
      structOf(notLiteralIndented, "theme", "t"),
    );
    expect(structOf(notLiteralBraced, "theme", "t").colors).toEqual({
      c: "+1--c",
      d: "+1//c",
    });
    expect(errorsOf(notLiteralBraced)).toEqual([]);
    const adjacent = `define theme.t {
  colors { a = 1--c }
    b = true--c }
  }
}
`;
    expect(structOf(adjacent, "theme", "t").colors).toEqual({ a: 1, b: true });
    expect(errorsOf(adjacent)).toEqual([]);
    expect(struct.list).toEqual([2]);
    expect(struct).toEqual(structOf(indented, "theme", "t"));
    expect(errorsOf(braced)).toEqual([]);
  });
});

describe("commas", () => {
  test("a comma at the end of a line and a comma directly before `}` are ignored", () => {
    const text = `define animation.a {
  timing {
    duration = 1,
    delay = 2,
  }
  keyframes { (from) { opacity = 0, }, (to) { opacity = 1 }, }
}
`;
    const struct = structOf(text, "animation", "a");
    expect(struct.timing).toEqual({ duration: 1, delay: 2 });
    expect(struct.keyframes).toEqual([
      { opacity: 0, offset: 0 },
      { opacity: 1, offset: 1 },
    ]);
    expect(errorsOf(text)).toEqual([]);
  });

  test("a comma before a comment is a trailing comma", () => {
    const text = `define theme.t {
  colors {
    value = 1, -- trailing } {
    other = 2, -- trailing } {
    list { "red", -- } note
      "blue", -- } note
    }
  }
}
`;
    expect(errorsOf(text)).toEqual([]);
    expect(structOf(text, "theme", "t").colors).toEqual({
      value: 1,
      other: 2,
      list: ["red", "blue"],
    });
  });

  test("a comma between two properties on one line separates them, as `;` does", () => {
    const text = `define animation.a {
  timing { duration = 1, delay = 2 }
}
`;
    expect(errorsOf(text)).toEqual([]);
    expect(structOf(text, "animation", "a").timing).toEqual({
      duration: 1,
      delay: 2,
    });
    for (const key of ['"b"', "$b", '["b"]', "2"]) {
      const keyed = (sep: string) => `theme t {
  g { a = 1${sep} ${key} = 2 }
}
`;
      expect(errorsOf(keyed(",")), key).toEqual([]);
      expect(structOf(keyed(","), "theme", "t"), key).toEqual(
        structOf(keyed(";"), "theme", "t"),
      );
    }
    const unicode = `define theme.t {
  g { a = 1, 名 = 2, tail = 3 }
}
`;
    expect(errorsOf(unicode)).toEqual([]);
    expect(structOf(unicode, "theme", "t").g).toMatchObject({ a: 1, tail: 3 });
  });

  test("a comma between two list values on one line separates them, as `;` does", () => {
    const text = `define morph.m {
  method = "match"
  keyframes {
    (from) { eyes { state = "open" } }
    (to) { eyes { state = "closed" } }
  }
  clips {
    { between { "a" }, targets { "b", "c" } }
  }
}
`;
    expect(errorsOf(text)).toEqual([]);
    expect(structOf(text, "morph", "m").clips).toEqual([
      { between: ["a"], targets: ["b", "c"] },
    ]);
    for (const value of ['"a"', "a"]) {
      const beforeObject = `theme t {
  entries { ${value}, { v = 1 } }
}
`;
      expect(errorsOf(beforeObject), value).toEqual([]);
      expect(structOf(beforeObject, "theme", "t").entries, value).toEqual([
        "a",
        { v: 1 },
      ]);
    }
  });

  test("a comma between a property and a nested block separates them, and the block keeps its own header", () => {
    const style = `define style.banner {
  (&.card) { opacity = 0.5, (> text) { text_color = "red" } }
}
`;
    expect(errorsOf(style)).toEqual([]);
    expect(structOf(style, "style", "banner")["&.card"]).toEqual({
      opacity: "0.5",
      "> text": { "text-color": "red" },
    });

    const animation = `define animation.a {
  timing { duration = 1, nested { delay = 2 } }
}
`;
    expect(errorsOf(animation)).toEqual([]);
    expect(structOf(animation, "animation", "a").timing).toEqual({
      duration: 1,
      nested: { delay: 2 },
    });
  });

  test("one-line blocks with commas lower to the struct of their `;` forms in a morph body and a style body", () => {
    const morph = (sep: string) => `morph m {
  method = bend
  keyframes {
    from { eyes { state = open } }
    to { eyes { state = closed } }
  }
  clips { { between { eyelash-right${sep} eyelash-top-right }${sep} targets { a${sep} b } } }
  paints = { { targets { a }${sep} state = eyes.closed${sep} fill = red }${sep} { targets { b }${sep} state = eyes.closed${sep} fill = blue } }
}
`;
    expect(errorsOf(morph(","))).toEqual([]);
    expect(structOf(morph(","), "morph", "m")).toEqual(
      structOf(morph(";"), "morph", "m"),
    );
    expect(structOf(morph(","), "morph", "m").paints).toEqual([
      { targets: ["a"], state: "eyes.closed", fill: "red" },
      { targets: ["b"], state: "eyes.closed", fill: "blue" },
    ]);

    const style = (sep: string) => `style s {
  &.a { opacity = 1${sep} text-color = red${sep} > text { margin = 2${sep} padding = 3 } }
}
`;
    expect(errorsOf(style(","))).toEqual([]);
    expect(structOf(style(","), "style", "s")).toEqual(
      structOf(style(";"), "style", "s"),
    );
  });

  test("a comma inside a property's value stays part of the value", () => {
    const text = `define style.s {
  (&.a) {
    transition_property = "background-color, opacity"
    font_family = "\\"Courier Prime\\", serif"
  }
}
`;
    expect(structOf(text, "style", "s")["&.a"]).toEqual({
      "transition-property": "background-color, opacity",
      "font-family": '"Courier Prime", serif',
    });
    expect(errorsOf(text)).toEqual([]);
  });
});

describe("indentation inside a block", () => {
  const BODY = `define morph.m {
  method = "match"
  keyframes {
    (from) {
      eyes {
        state = "open"
      }
    }
    (to) { eyes { state = "closed" } }
  }
  clips {
    {
      between { "a" }
      targets {
        "b"
        "c"
      }
    }
  }
}
`;

  test("changing any line's indentation, or removing it, leaves the struct unchanged", () => {
    const expected = structOf(BODY, "morph", "m");
    expect(expected.clips).toEqual([{ between: ["a"], targets: ["b", "c"] }]);
    const lines = BODY.split("\n");
    const isInside = (index: number) =>
      index >= 3 && index <= 18 && index !== 10;
    const inside = lines
      .map((line, index) => ({ line, index }))
      .filter(({ index }) => isInside(index));
    for (const { line, index } of inside) {
      for (const indent of ["", " ", "\t", "          "]) {
        const changed = [...lines];
        changed[index] = indent + line.trimStart();
        const source = changed.join("\n");
        expect(structOf(source, "morph", "m"), source).toEqual(expected);
      }
    }
    const flat = lines
      .map((line, index) => (isInside(index) ? line.trimStart() : line))
      .join("\n");
    expect(structOf(flat, "morph", "m")).toEqual(expected);
    expect(diagnosticsOf(flat).filter((d) => d.severity === 1)).toEqual([]);
  });

  test("an invalid colon mark before a block's `{` is reported on the colon, not read as a key", () => {
    const text = `define theme.t {
  values { - { a = 1 } }
  colors { accents: { value = "red" } }
}
`;
    expect(errorsOf(text)).toMatchObject([
      { message: "Invalid syntax", line: 1, text: "-" },
      { message: "Expected '=' when parsing field, got ':'", line: 2, text: ":" },
    ]);
    const struct = structOf(text, "theme", "t");
    expect(struct.values).toEqual([{ a: 1 }]);
    expect(Object.keys(struct.colors)).not.toContain("accents:");
  });

  test("a brace inside a comment leaves an indented line in the multiline form", () => {
    const text = `define theme.t {
  values {
    2 -- } note
    "red"
  }
  other = 1 -- see {a}
  more = 3 -- { b }
}
`;
    expect(errorsOf(text)).toEqual([]);
    expect(structOf(text, "theme", "t")).toMatchObject({
      values: [2, "red"],
      other: 1,
      more: 3,
    });
  });

  test("a brace in a comment right after a literal leaves an indented line in the multiline form", () => {
    const text = `define theme.t {
  values {
    2-- } note
    3
  }
  flags {
    true-- } note
    false
  }
  names {
    "a"-- { note
  }
  group {
    k = 4-- } note
    j = false-- { note
    pick = "a[x='}']"
    label = "&[data-label=\\"}\\"]"
  }
}
`;
    expect(errorsOf(text)).toEqual([]);
    const struct = structOf(text, "theme", "t");
    expect(struct).toMatchObject({
      values: [2, 3],
      names: ["a"],
      group: { k: 4, j: false, pick: "a[x='}']", label: '&[data-label="}"]' },
    });
    expect(struct.flags).toHaveLength(2);
  });

  test("an invalid colon `key:` header or `-` item inside a block is reported on its mark", () => {
    const text = `define theme.t {
  colors {
    accents:
      - "red"
  }
}
`;
    const errors = errorsOf(text);
    expect(errors).toMatchObject([
      { message: "Expected '=' when parsing field, got ':'", line: 2, text: ":" },
      { message: "Invalid syntax", line: 3, text: "-" },
    ]);
    const quoted = `style t {
  outer {
    &[data-label="x"]:
      color = red
    &[data-label='a;b']:
      color = blue
    &[data-label='a{b']: { color = green }
  }
}
`;
    expect(errorsOf(quoted).map((d) => [d.message, d.line, d.text])).toEqual([
      ["Expected '=' when parsing field, got ':'", 2, ":"],
      ["Expected '=' when parsing field, got ':'", 4, ":"],
      ["Expected '=' when parsing field, got ':'", 6, ":"],
    ]);
    const comma = `theme t {
  outer {
    accents:,
      v = 1
    &[data-label='a;b']:,
      w = 2
  }
}
`;
    expect(errorsOf(comma).map((d) => [d.message, d.line, d.text])).toEqual([
      ["Expected '=' when parsing field, got ':'", 2, ":"],
      ["Expected '=' when parsing field, got ':'", 4, ":"],
    ]);
    expect(structOf(comma, "theme", "t").outer).toEqual({ v: 1, w: 2 });
  });
});

describe("a field named __proto__", () => {
  test.each([
    ["a scalar property", '__proto__ = "pointer"', "pointer"],
    ["an object property", '__proto__ = { color = "red" }', { color: "red" }],
    ["a nested block", '__proto__ { color = "red" }', { color: "red" }],
  ])("%s is an own field of the record", (_, line, value) => {
    const button = structOf(`define style.button {\n  ${line}\n  width = "1px"\n}\n`, "style", "button");
    expect(Object.hasOwn(button, "__proto__")).toBe(true);
    expect(button["__proto__"]).toEqual(value);
    expect(Object.getPrototypeOf(button)).toBe(Object.prototype);
    expect(button.width).toBe("1px");
  });
});
