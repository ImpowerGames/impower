// @vitest-environment node
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { describe, expect, it, vi } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { accept } from "./braceCompletionHarness";
import { complete } from "./completionHarness";
import { formatSource } from "../formatter/formatSource";

vi.setConfig({ testTimeout: 60_000 });

const MAIN = "file:///proj/main.sd";

const PROJECT = `define style.card {
  __accent = "red"
  border_color = "var(__accent)"
}

layout main {
  column.card #__gutter=20px {
    text "Score"
  }
}
`;

const config = { definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS } } as any;

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    ...config,
    files: [{ uri: MAIN, name: "main", type: "script", ext: "sd", text, languageId: "sparkdown", version: 1 }] as never,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program!;
};

const program = compile(PROJECT);

const completeAt = (source: string) => complete(source.replace("|", "@0"), { program, config }).items;

const labels = (source: string) => completeAt(source).map((item) => String(item.label));

const itemAt = (source: string, label: string) => {
  const items = completeAt(source);
  const item = items.find((i) => String(i.label) === label);
  expect(item, `${label} in ${items.map((i) => i.label).join(", ")}`).toBeDefined();
  return item!;
};

const hoverAt = async (text: string, needle: string, offsetInNeedle: number) => {
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri: MAIN, text, version: 1, languageId: "sparkdown" } });
  const document = documents.get(MAIN)!;
  const index = text.indexOf(needle);
  expect(index).toBeGreaterThanOrEqual(0);
  const hover = await getHover(
    document,
    documents.tree(MAIN),
    documents.annotations(MAIN),
    compile(text),
    undefined,
    document.positionAt(index + offsetInNeedle),
  );
  return (hover?.contents as { value: string } | undefined)?.value ?? "";
};

describe("property names complete inside `define style.NAME { … }` (I-3303)", () => {
  it("a body line offers the property names a style body offers", () => {
    const keyword = labels("style card {\n  te|\n}\n");
    expect(keyword).toContain("text_align");
    expect(labels("define style.card {\n  |\n}\n")).toContain("text_align");
    const define = labels("define style.card {\n  te|\n}\n");
    expect(define).toEqual(expect.arrayContaining(keyword.filter((label) => !label.startsWith("@"))));
  });

  it("a nested block offers the property names of that block", () => {
    expect(labels("define style.card {\n  (> text) {\n    |\n  }\n}\n")).toContain("text_align");
  });

  it("a property name in `define animation.NAME` offers the animation's fields", () => {
    expect(labels("define animation.fade {\n  tim|\n}\n")).toContain("timing");
  });
});

describe("value completion inside `define style.NAME { … }` inserts quoted values (I-3303)", () => {
  it("after `text_align = ` a value is inserted in quotes", () => {
    const source = "define style.card {\n  text_align = |\n}\n";
    const { text } = accept(source, itemAt(source, "center"));
    expect(text).toBe('define style.card {\n  text_align = "center"\n}\n');
  });

  it("inside the quotes a value completes without adding quotes", () => {
    const source = 'define style.card {\n  text_align = "c|"\n}\n';
    const { text } = accept(source, itemAt(source, "center"));
    expect(text).toBe('define style.card {\n  text_align = "center"\n}\n');
  });

  it("completing inside the quotes replaces the rest of the value", () => {
    const source = 'define style.card {\n  text_align = "c|enter"\n}\n';
    expect(accept(source, itemAt(source, "center")).text).toBe('define style.card {\n  text_align = "center"\n}\n');
  });

  it("a quote is closed where the compiler reads the string as closed", () => {
    const source = 'define style.card {\n  text_align = "c|, opacity = "1"\n}\n';
    expect(accept(source, itemAt(source, "center")).text).toBe('define style.card {\n  text_align = "center, opacity = "1"\n}\n');
    const open = 'define style.card {\n  text_align = "c|\n  opacity = "1"\n}\n';
    expect(accept(open, itemAt(open, "center")).text).toBe('define style.card {\n  text_align = "center"\n  opacity = "1"\n}\n');
  });

  it("completing a word inside a longer quoted value keeps the rest of the string", () => {
    const source = 'define style.card {\n  text_align = "c|enter "\n}\n';
    expect(accept(source, itemAt(source, "center")).text).toBe('define style.card {\n  text_align = "center "\n}\n');
  });

  it("a typed prefix is replaced by the quoted value", () => {
    const source = "define style.card {\n  text_align = c|\n}\n";
    const { text } = accept(source, itemAt(source, "center"));
    expect(text).toBe('define style.card {\n  text_align = "center"\n}\n');
  });

  it("inside the quotes the replaced range starts after the quote, so an editor filtering labels against it keeps the value", () => {
    const source = 'define style.card {\n  text_align = "c|"\n}\n';
    const item = itemAt(source, "center");
    const edit = item.textEdit as { range: { start: { character: number } }; newText: string };
    expect(edit.range.start.character).toBe('  text_align = "'.length);
    expect(String(item.label).startsWith("c")).toBe(true);
    expect(edit.newText).toBe("center");
  });

  it("an unclosed quote is closed by the inserted value", () => {
    const source = 'define style.card {\n  text_align = "c|\n}\n';
    const { text } = accept(source, itemAt(source, "center"));
    expect(text).toBe('define style.card {\n  text_align = "center"\n}\n');
  });

  it("inside single quotes a value completes and keeps them", () => {
    const closed = "define style.card {\n  text_align = 'c|'\n}\n";
    expect(accept(closed, itemAt(closed, "center")).text).toBe("define style.card {\n  text_align = 'center'\n}\n");
    const open = "define style.card {\n  text_align = 'c|\n}\n";
    expect(accept(open, itemAt(open, "center")).text).toBe("define style.card {\n  text_align = 'center'\n}\n");
  });

  it("`stack` in `define stream.NAME` offers the values `stack` offers in a stream body, in quotes", () => {
    expect(labels("stream phone {\n  stack = |\n}\n")).toEqual(expect.arrayContaining(["top", "bottom"]));
    const source = "define stream.phone {\n  stack = |\n}\n";
    expect(accept(source, itemAt(source, "bottom")).text).toBe('define stream.phone {\n  stack = "bottom"\n}\n');
  });

  it("inside a nested block a value is inserted in quotes", () => {
    const source = "define style.card {\n  (@hovered) { text_align = | }\n}\n";
    const { text } = accept(source, itemAt(source, "center"));
    expect(text).toBe('define style.card {\n  (@hovered) { text_align = "center" }\n}\n');
  });
});

describe("selector parts complete inside a parenthesised key (I-3303)", () => {
  it("`(#` offers the props a `#` key offers in a style body", () => {
    const keyword = labels("style card {\n  #|\n}\n");
    expect(keyword.length).toBeGreaterThan(0);
    expect(labels("define style.card {\n  (#|\n}\n")).toEqual(expect.arrayContaining(keyword));
  });

  it("`(@` offers the states an `@` key offers in a style body", () => {
    const keyword = labels("style card {\n  @|\n}\n");
    expect(keyword.length).toBeGreaterThan(0);
    expect(labels("define style.card {\n  (@|\n}\n")).toEqual(expect.arrayContaining(keyword));
  });

  it("a state chosen inside `(` closes the rule, and before a written `)` it is inserted alone", () => {
    const open = "define style.card {\n  (@sh|\n}\n";
    const opened = completeAt(open).find((i) => String(i.label) === "@show");
    expect(opened).toBeDefined();
    expect(accept(open, opened!).text).toBe("define style.card {\n  (@show) {  }\n}\n");
    const closed = "define style.card {\n  (@sh|) { opacity = 1 }\n}\n";
    const inside = completeAt(closed).find((i) => String(i.label) === "@show");
    expect(inside).toBeDefined();
    expect(accept(closed, inside!).text).toBe("define style.card {\n  (@show) { opacity = 1 }\n}\n");
  });
});

describe("keyframe positions complete in `define animation` and `define morph` (I-3303)", () => {
  for (const kind of ["animation", "morph"]) {
    const body = (line: string) => `define ${kind}.blink {\n  keyframes {\n    ${line}\n  }\n}\n`;

    it(`in \`define ${kind}\` a blank line inserts a whole parenthesised position`, () => {
      const source = body("|");
      expect(accept(source, itemAt(source, "from")).text).toBe(body("(from) {  }"));
    });

    it(`in \`define ${kind}\` after an auto-closed \`(\` only the position is inserted`, () => {
      const source = body("(f|)");
      const item = itemAt(source, "from");
      expect(String(item.label).startsWith("f")).toBe(true);
      expect(accept(source, item).text).toBe(body("(from)"));
    });

    it(`in \`define ${kind}\` after an open \`(\` the position and its block are inserted`, () => {
      const source = body("(f|");
      expect(accept(source, itemAt(source, "from")).text).toBe(body("(from) {  }"));
    });

    it(`in \`define ${kind}\` inside a written position the rest of it is replaced`, () => {
      const source = body("(f|rom)");
      expect(accept(source, itemAt(source, "from")).text).toBe(body("(from)"));
      const bare = body("f|rom");
      expect(accept(bare, itemAt(bare, "from")).text).toBe(body("(from) {  }"));
    });
  }
});

const BOX_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
<g data-name="shape.dialogue default"><path data-name="rim" d="M0,0 L100,0 L100,100 L0,100Z"/></g>
<g data-name="shape.action"><path data-name="rim" d="M10,10 L90,10 L90,90 L10,90Z"/></g>
</svg>`;

describe("a picture name completes in quotes after `image =` in `define style.NAME` (I-3303)", () => {
  const PICTURES = compile('define image.ui_box {\n  src = "ui_box.png"\n}\n');
  const pictureItem = (source: string, label: string) => {
    const items = complete(source.replace("|", "@0"), { program: PICTURES, config }).items;
    const item = items.find((i) => String(i.label) === label);
    expect(item, `${label} in ${items.map((i) => i.label).join(", ")}`).toBeDefined();
    return item!;
  };
  const QUOTED = 'define style.card {\n  image = "ui_box"\n}\n';

  for (const [where, source] of [
    ["after `image = `", "define style.card {\n  image = |\n}\n"],
    ["after an open quote", 'define style.card {\n  image = "u|\n}\n'],
    ["inside closed quotes", 'define style.card {\n  image = "u|"\n}\n'],
    ["inside the name in closed quotes", 'define style.card {\n  image = "u|i_box"\n}\n'],
  ] as const) {
    it(where, () => {
      expect(accept(source, pictureItem(source, "ui_box")).text).toBe(QUOTED);
    });
  }

  for (const [where, source] of [
    ["after `background_image = `", "define style.card {\n  background_image = |\n}\n"],
    ["inside closed quotes after `background_image = `", 'define style.card {\n  background_image = "u|"\n}\n'],
    ["after `background_image = ` in a parenthesised rule", "define style.card {\n  (@hovered) { background_image = | }\n}\n"],
  ] as const) {
    it(`${where}, in quotes (I-3304)`, () => {
      const expected = source.replace(/"u\|"|\|/, '"ui_box"');
      expect(accept(source, pictureItem(source, "ui_box")).text).toBe(expected);
    });
  }

  it("inside the name before a spaced option, keeping the option", () => {
    const source = 'define style.card {\n  image = "u|i_box : shape"\n}\n';
    expect(accept(source, pictureItem(source, "ui_box")).text).toBe('define style.card {\n  image = "ui_box : shape"\n}\n');
  });

  it("after a comma", () => {
    const source = 'define style.card {\n  opacity = "1",image = |\n}\n';
    expect(accept(source, pictureItem(source, "ui_box")).text).toBe('define style.card {\n  opacity = "1",image = "ui_box"\n}\n');
  });

  for (const [where, source] of [
    ["inside single quotes", "define style.card {\n  image = 'u|'\n}\n"],
    ["after an open single quote", "define style.card {\n  image = 'u|\n}\n"],
  ] as const) {
    it(`${where}, keeping the author's quote`, () => {
      const item = pictureItem(source, "ui_box");
      const edit = item.textEdit as { range: { start: { character: number } } };
      expect(edit.range.start.character).toBe("  image = '".length);
      expect(accept(source, item).text).toBe("define style.card {\n  image = 'ui_box'\n}\n");
    });
  }

  it("a picture option completes inside single quotes as inside double quotes", () => {
    const compiler = new SparkdownCompiler();
    compiler.configure({
      ...config,
      files: [
        { uri: MAIN, name: "main", type: "script", ext: "sd", text: "", languageId: "sparkdown", version: 1 },
        { uri: "file:///proj/ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX_SVG },
      ] as never,
    });
    const program = compiler.compile({ textDocument: { uri: MAIN } }).program!;
    const options = (source: string) =>
      complete(source, { program, config })
        .items.map((i) => String(i.label))
        .sort();
    const double = options('define style.card {\n  image = "ui_box:@0"\n}\n');
    expect(double).toContain("shape");
    expect(options("define style.card {\n  image = 'ui_box:@0'\n}\n")).toEqual(double);
  });

  it("the keyword form keeps the bare name", () => {
    const source = "style card {\n  image = |\n}\n";
    expect(accept(source, pictureItem(source, "ui_box")).text).toBe("style card {\n  image = ui_box\n}\n");
  });
});

const EYES_SVG = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="lids eyes.open default" id="open"/>
<g data-name="lids eyes.closed" id="closed"/>
</svg>`;

describe("a field after `,` or `;` on a line completes as on a line of its own (I-3303)", () => {
  for (const [kind, line, expected] of [
    ["style.card", 'opacity = "1", te|', "text_align"],
    ["style.card", 'opacity = "1"; te|', "text_align"],
    ["animation.pulse", "timing { duration = 0.8, it| }", "iterations"],
    ["framing.sofa", 'x = "60%", z|', "zoom"],
    ["stream.phone", 'advance = "auto", st|', "stack"],
  ] as const) {
    it(`\`${line}\` in \`define ${kind}\``, () => {
      expect(labels(`define ${kind} {\n  ${line}\n}\n`)).toContain(expected);
    });
  }

  for (const [kind, body, expected] of [
    ["style.card", '(@initial) = { color = "#fff", b| }', "background_color"],
    ["style.card", "(@hovered) = { b| }", "background_color"],
    ["animation.fade", "timing = {\n    i|\n  }", "iterations"],
  ] as const) {
    it(`inside \`= { … }\` in \`define ${kind}\`: \`${body.replace(/\n\s*/g, " ")}\``, () => {
      expect(labels(`define ${kind} {\n  ${body}\n}\n`)).toContain(expected);
    });
  }

  it("a table in a define of another kind keeps its own completion", () => {
    expect(labels("define character.hero {\n  tag = h|\n}\n")).toContain("hero");
    expect(labels("define character.hero {\n  tags = { h| }\n}\n")).toContain("hero");
    expect(labels("define character.hero {\n  tags = { first, h| }\n}\n")).toContain("hero");
  });

  it("a block chosen inside `= { … }` is inserted as a table field", () => {
    const keyframes = "define animation.fade {\n  keyframes = {\n    f|\n  }\n}\n";
    expect(accept(keyframes, itemAt(keyframes, "from")).text).toBe("define animation.fade {\n  keyframes = {\n    from = {  }\n  }\n}\n");
    const morph = "define morph.blink {\n  keyframes = {\n    f|\n  }\n}\n";
    expect(accept(morph, itemAt(morph, "from")).text).toBe("define morph.blink {\n  keyframes = {\n    from = {  }\n  }\n}\n");
    const timing = "define animation.fade {\n  t|\n}\n";
    expect(accept(timing, itemAt(timing, "timing")).text).not.toContain("= {");
  });

  it("a state after `, (@` is offered as on a line of its own", () => {
    expect(labels('define style.card {\n  opacity = "1", (@|\n}\n')).toEqual(labels("define style.card {\n  (@|\n}\n"));
  });
});

describe("`@showing`, `@variant` and `@speaker` in a define of another kind are plain key text (I-3303)", () => {
  it("they offer no layout or speaker names", () => {
    expect(labels("define character.hero {\n  (@showing(|)) = 1\n}\n")).toEqual([]);
    expect(labels("define style.card {\n  (@showing(|)) { opacity = 1 }\n}\n")).toContain("main");
    const speakers = compile("define character.hero {\n}\n");
    const speakerLabels = (source: string) =>
      complete(source.replace("|", "@0"), { program: speakers, config }).items.map((item) => String(item.label));
    expect(speakerLabels("define style.card {\n  (@speaker(|)) { opacity = 1 }\n}\n")).toContain("hero");
    expect(speakerLabels("define character.villain {\n  (@speaker(|)) = 1\n}\n")).toEqual([]);
  });

  it("they have no style selector hover", async () => {
    const text = "define character.hero {\n  (@showing(hud)) = 1\n  (@variant(shout)) = 2\n  (@speaker(hero)) = 3\n}\n";
    for (const word of ["showing", "variant", "speaker"]) {
      expect(await hoverAt(text, word, 1)).toBe("");
    }
    expect(await hoverAt("define style.card {\n  (@showing(hud)) { opacity = 1 }\n}\n", "showing", 1)).not.toBe("");
  });
});

describe("`define morph.NAME` completes while it is being written (I-3303)", () => {
  it("an unclosed body offers the fields the keyword form's unclosed body offers", () => {
    const keyword = labels("morph blink {\n  |");
    expect(keyword).toContain("method");
    expect(labels("define morph.blink {\n  |")).toEqual(keyword);
  });

  it("a value with `}` on the same line is offered and inserted in quotes", () => {
    const source = "define morph.blink {\n  method = | }\n";
    expect(accept(source, itemAt(source, "match")).text).toBe('define morph.blink {\n  method = "match" }\n');
  });

  it("a value after an open quote closes it", () => {
    const source = 'define morph.blink {\n  method = "m|\n}\n';
    expect(accept(source, itemAt(source, "match")).text).toBe('define morph.blink {\n  method = "match"\n}\n');
  });

  it("a value inside single quotes completes and keeps them", () => {
    const closed = "define morph.blink {\n  method = 'm|'\n}\n";
    expect(accept(closed, itemAt(closed, "match")).text).toBe("define morph.blink {\n  method = 'match'\n}\n");
    const open = "define morph.blink {\n  method = 'm|\n}\n";
    expect(accept(open, itemAt(open, "match")).text).toBe("define morph.blink {\n  method = 'match'\n}\n");
  });

  it("a double quote inside an earlier single-quoted value does not open a value", () => {
    const double = labels('define morph.blink {\n  timing { easing = "a"; trigger = "|" }\n}\n');
    expect(double.length).toBeGreaterThan(0);
    expect(labels("define morph.blink {\n  timing { easing = 'a\"b'; trigger = '|' }\n}\n")).toEqual(double);
  });

  for (const [written, expected] of [
    ['method="|"', 'method="match"'],
    ["method='|'", "method='match'"],
    ['method="|', 'method="match"'],
  ] as const) {
    it(`\`${written}\` with no space after \`=\` inserts the value alone`, () => {
      const source = `define morph.blink {\n  ${written}\n}\n`;
      expect(accept(source, itemAt(source, "match")).text).toBe(`define morph.blink {\n  ${expected}\n}\n`);
    });
  }

  it("a value completed inside its quotes replaces the rest of the value", () => {
    const source = 'define morph.blink {\n  method = "m|atch"\n}\n';
    expect(accept(source, itemAt(source, "match")).text).toBe('define morph.blink {\n  method = "match"\n}\n');
  });

  it("a word completed inside a longer quoted value keeps the rest of the string", () => {
    const source = 'define morph.blink {\n  method = "m|atch extra"\n}\n';
    expect(accept(source, itemAt(source, "match")).text).toBe('define morph.blink {\n  method = "match extra"\n}\n');
  });

  const eyesProgram = () => {
    const compiler = new SparkdownCompiler();
    compiler.configure({
      ...config,
      files: [
        { uri: MAIN, name: "main", type: "script", ext: "sd", text: "", languageId: "sparkdown", version: 1 },
        { uri: "file:///proj/bunny.svg", type: "image", name: "bunny", ext: "svg", data: EYES_SVG },
      ] as never,
    });
    return compiler.compile({ textDocument: { uri: MAIN } }).program!;
  };

  const acceptEyes = (source: string, label: string) => {
    const item = complete(source.replace("|", "@0"), { program: eyesProgram(), config }).items.find((i) => String(i.label) === label);
    expect(item, label).toBeDefined();
    return accept(source, item!).text;
  };

  it("a state after `group.` completes the bare state name", () => {
    expect(acceptEyes("define morph.blink {\n  when = eyes.|\n}\n", "closed")).toBe("define morph.blink {\n  when = eyes.closed\n}\n");
  });

  it("a state after `group.` in a `when` list completes the bare state name", () => {
    expect(acceptEyes("define morph.blink {\n  when {\n    eyes.|\n  }\n}\n", "closed")).toBe(
      "define morph.blink {\n  when {\n    eyes.closed\n  }\n}\n",
    );
  });

  it("a condition completed inside a written condition in a `when` list replaces all of it", () => {
    expect(acceptEyes("define morph.blink {\n  when {\n    e|yes.open\n  }\n}\n", "eyes.closed")).toBe(
      'define morph.blink {\n  when {\n    "eyes.closed"\n  }\n}\n',
    );
  });
});

describe("the editor reads `= { … }` tables and bracket keys as the compiler does (I-3303)", () => {
  it("a morph's `timing = { trigger = … }` limits keyframe fields as `timing { … }` does", () => {
    const block = labels('define morph.blink {\n  timing { trigger = "change" }\n  keyframes {\n    (from) {\n      eyes { | }\n    }\n  }\n}\n');
    expect(block.length).toBeGreaterThan(0);
    expect(
      labels('define morph.blink {\n  timing = { trigger = "change" }\n  keyframes {\n    (from) {\n      eyes { | }\n    }\n  }\n}\n'),
    ).toEqual(block);
  });

  it("a parent's `timing = { trigger = … }` reaches its child as `timing { … }` does", () => {
    const child = (parentTiming: string) =>
      labels(
        ["define morph.base {", `  ${parentTiming}`, "}", "define morph.child as base {", "  keyframes {", "    {", "      |", "    }", "  }", "}", ""].join("\n"),
      )
        .filter((label) => label === "offset" || label === "state")
        .sort();
    expect(child('timing = { trigger = "change" }')).toEqual(child('timing { trigger = "change" }'));
  });

  it("states written in `keyframes = { … }` are read as states written in `keyframes { … }`", () => {
    const block = labels('define morph.blink {\n  keyframes {\n    (from) { eyes { state = "open" } }\n  }\n  rest { | }\n}\n');
    expect(block.length).toBeGreaterThan(0);
    expect(labels('define morph.blink {\n  keyframes = { from = { eyes = { state = "open" } } }\n  rest { | }\n}\n')).toEqual(block);
  });

  for (const [shape, body] of [
    ['`["timing"] = { … }` on one line', '["timing"] = { i| }'],
    ['`["timing"] = { … }` over lines', '["timing"] = {\n    i|\n  }'],
    ['`["timing"] { … }`', '["timing"] {\n    i|\n  }'],
  ] as const) {
    it(`fields complete inside ${shape}`, () => {
      expect(labels(`define animation.fade {\n  ${body}\n}\n`)).toContain("iterations");
    });
  }

  it("states complete inside bracket-keyed tables", () => {
    const compiler = new SparkdownCompiler();
    compiler.configure({
      ...config,
      files: [
        { uri: MAIN, name: "main", type: "script", ext: "sd", text: "", languageId: "sparkdown", version: 1 },
        { uri: "file:///proj/bunny.svg", type: "image", name: "bunny", ext: "svg", data: EYES_SVG },
      ] as never,
    });
    const eyes = compiler.compile({ textDocument: { uri: MAIN } }).program!;
    const source = 'define morph.blink {\n  keyframes = {\n    ["from"] = {\n      ["eyes"] = {\n        state = @0\n      }\n    }\n  }\n}\n';
    expect(complete(source, { program: eyes, config }).items.map((item) => String(item.label))).toEqual(
      expect.arrayContaining(["open", "closed"]),
    );
  });

  it("a style `image` inside `= { … }` has the hover it has inside `{ … }`", async () => {
    const block = await hoverAt('define style.card {\n  (@hovered) {\n    image = "ui_box"\n  }\n}\n', "image", 2);
    expect(block).not.toBe("");
    expect(await hoverAt('define style.card {\n  (@hovered) = {\n    image = "ui_box"\n  }\n}\n', "image", 2)).toBe(block);
  });
});

describe("completion and hover at the edges of a define body (I-3303)", () => {
  it("a selector typed inside `( … )` is not offered property names", () => {
    expect(labels('define style.card {\n  (> t|) {\n    text_color = "#fff"\n  }\n}\n')).not.toContain("text_color");
  });

  it("a cursor outside a closed quoted value is not completing that value", () => {
    expect(labels('define style.card {\n  text_align = "center"|\n}\n')).not.toContain("left");
    expect(labels('define style.card {\n  text_align = |"center"\n}\n')).not.toContain("left");
  });

  it("a cursor right after the body's `{` completes as on a line of its own", () => {
    expect(labels("define morph.blink {|}\n")).toEqual(expect.arrayContaining(labels("define morph.blink {\n  |\n}\n")));
    expect(labels("define morph.blink {|}\n")).toContain("method");
    expect(labels("define style.card {|}\n")).toContain("text_align");
  });

  it("a field right after the body's `{` has its hover", async () => {
    expect(await hoverAt('define morph.blink {method = "bend"}\n', "method", 0)).not.toBe("");
  });

  for (const kind of ["animation", "morph"]) {
    it(`a keyframe position typed after \`(\` inside \`keyframes = { … }\` in \`define ${kind}\` becomes a table field`, () => {
      const table = (line: string) => `define ${kind}.blink {\n  keyframes = {\n    ${line}\n  }\n}\n`;
      const open = table("(f|");
      expect(accept(open, itemAt(open, "from")).text).toBe(table("from = {  }"));
      const closed = table("(f|)");
      expect(accept(closed, itemAt(closed, "from")).text).toBe(table("from = {  }"));
    });
  }

  it("a stream setting has its hover under a bracket key, and none inside a string", async () => {
    expect(await hoverAt('define stream.phone {\n  ["advance"] = "auto"\n}\n', "advance", 2)).not.toBe("");
    expect(await hoverAt('define stream.phone {\n  note = "advance = auto"\n}\n', "advance", 2)).toBe("");
  });

  it("a style `image` under a bracket key has its hover", async () => {
    expect(await hoverAt('define style.card {\n  ["image"] = "ui_box"\n}\n', "image", 2)).toBe(
      await hoverAt('define style.card {\n  image = "ui_box"\n}\n', "image", 2),
    );
  });

  it("a custom property key has its hover under a bracket key, and a bare word in a value has none", async () => {
    expect(await hoverAt('define style.card {\n  ["__accent"] = "red"\n}\n', "__accent", 3)).toContain("`--accent`");
    expect(await hoverAt('define style.card {\n  __accent = "red"\n  text_color = __accent\n}\n', "= __accent", 5)).toBe("");
  });
});

describe("comments, bracket keys, quoted items and unclosed tables read as the compiler reads them (I-3303)", () => {
  for (const [shape, source, expected] of [
    ["a comment line before the field", "define style.card {\n  -- header\n  te|\n}\n", "text_align"],
    ["a trailing comment on the previous field", 'define style.card {\n  opacity = "1" -- visible\n  te|\n}\n', "text_align"],
    ["a comment line before a blank line", "define style.card {\n  -- header\n  |\n}\n", "text_align"],
    ["a comment before a morph field", "define morph.blink {\n  -- comment\n  |\n}\n", "method"],
    ["a comment before a keyframe position", "define animation.fade {\n  keyframes {\n    -- start\n    |\n  }\n}\n", "from"],
    ["a comment before a state key", "define style.card {\n  -- states\n  (@|\n}\n", "@show"],
    ["a comment before a custom property", "define style.card {\n  -- tokens\n  __|\n}\n", "__accent"],
    ["an unread line before the field", "define style.card {\n  store x = 1\n  te|\n}\n", "text_align"],
    ["a bracket-keyed morph value", 'define morph.blink {\n  ["method"] = |\n}\n', "match"],
    ["a bracket-keyed timing field", 'define morph.blink {\n  timing = { ["trigger"] = | }\n}\n', "change"],
  ] as const) {
    it(`completes after ${shape}`, () => {
      expect(labels(source)).toContain(expected);
    });
  }

  it("a bracket-keyed morph value inside quotes inserts the value alone", () => {
    const source = 'define morph.blink {\n  ["method"] = "m|"\n}\n';
    expect(accept(source, itemAt(source, "match")).text).toBe('define morph.blink {\n  ["method"] = "match"\n}\n');
  });

  it("a quoted condition in a `when` list completes as a bare one does", () => {
    const compiler = new SparkdownCompiler();
    compiler.configure({
      ...config,
      files: [
        { uri: MAIN, name: "main", type: "script", ext: "sd", text: "", languageId: "sparkdown", version: 1 },
        { uri: "file:///proj/bunny.svg", type: "image", name: "bunny", ext: "svg", data: EYES_SVG },
      ] as never,
    });
    const eyes = compiler.compile({ textDocument: { uri: MAIN } }).program!;
    const offered = (source: string) => complete(source, { program: eyes, config }).items.map((item) => String(item.label)).sort();
    const bare = offered("define morph.blink {\n  when {\n    eyes.@0\n  }\n}\n");
    expect(bare).toContain("closed");
    expect(offered('define morph.blink {\n  when {\n    "eyes.@0"\n  }\n}\n')).toEqual(bare);
  });

  it("a cursor right before a morph value's opening quote completes nothing", () => {
    expect(labels('define morph.blink {\n  method = |"match"\n}\n')).toEqual([]);
  });

  for (const [kind, body] of [
    ["animation.fade", "timing = {\n    |"],
    ["animation.fade", "timing = {\n    duration = 1,\n    |"],
    ["morph.blink", "timing = {\n    |"],
  ] as const) {
    it(`inside an unclosed \`= { … }\` in \`define ${kind}\` the table's fields are offered`, () => {
      const block = labels(`define ${kind} {\n  timing {\n    |`);
      expect(block.length).toBeGreaterThan(0);
      expect(labels(`define ${kind} {\n  ${body}`)).toEqual(block);
    });
  }

  for (const [kind, last] of [
    ["animation.fade", 'from = { opacity = "0" }'],
    ["morph.blink", 'from = { eyes = { state = "open" } }'],
  ] as const) {
    it(`inside an unclosed \`keyframes = { … }\` whose last entry is a closed table, in \`define ${kind}\`, positions are offered`, () => {
      const found = labels(`define ${kind} {\n  keyframes = {\n    ${last}\n    |`);
      expect(found).toContain("to");
      expect(found).not.toContain("keyframes");
    });
  }

  it("states in an anonymous paint block do not become a container named `0`", () => {
    const source =
      'define morph.blink {\n  keyframes {\n    (from) { eyes { state = "open" } }\n  }\n  paints {\n    { state = "closed" }\n  }\n  rest { | }\n}\n';
    expect(labels(source)).not.toContain("0");
  });

  it("outside the braces and without `(`, nothing is offered as a selector or a property", () => {
    expect(labels("define style.card\n|\n{\n}\n")).not.toContain("text_align");
    expect(labels("define style.card {\n  #|\n}\n").filter((label) => label.startsWith("#"))).toEqual([]);
    expect(labels("define style.card {\n  [|\n}\n").filter((label) => label.startsWith("["))).toEqual([]);
  });

  it("a style `image` with no value yet has its hover, and the hover stays on the key's name", async () => {
    expect(await hoverAt("define style.card {\n  image =\n}\n", "image", 2)).not.toBe("");
    expect(await hoverAt('define style.card {\n  ["image"] = "ui_box"\n}\n', '["image"]', 0)).toBe("");
  });
});

describe("formatting keeps a parenthesised key as written (I-3303)", () => {
  it("spaces inside a selector key's parentheses stay, as they do in a style block's key", () => {
    const keyword = formatSource('style card {\n  @screen_size( sm ) { corner = 4px }\n}\n');
    expect(keyword).toContain("@screen_size( sm )");
    const define = formatSource('define style.card {\n  (@screen_size( sm )) { corner = "4px" }\n}\n');
    expect(define).toContain("(@screen_size( sm ))");
  });
});

describe("morph completion reads define-form morphs as it reads keyword ones (I-3303)", () => {
  const offered = (base: string[], child: string[]) =>
    labels([...base, ...child, ""].join("\n"))
      .filter((label) => label === "offset" || label === "state")
      .sort();

  it("a child of a change-triggered parent is offered the parent's keyframe fields", () => {
    const keyword = offered(
      ["morph base {", "  timing { trigger = change }", "}"],
      ["morph child as base {", "  keyframes {", "    {", "      |", "    }", "  }", "}"],
    );
    const define = offered(
      ["define morph.base {", '  timing { trigger = "change" }', "}"],
      ["define morph.child as base {", "  keyframes {", "    {", "      |", "    }", "  }", "}"],
    );
    expect(define).toEqual(keyword);
  });
});

const CUSTOM = ["__accent", "__gutter", "__theme_color_sky_40"];

describe("custom property names complete and hover inside `define style.NAME { … }` (I-3303)", () => {
  it("at the start of a key", () => {
    const found = labels("define style.panel {\n  __|\n}\n");
    expect(found).toEqual(expect.arrayContaining(CUSTOM));
    expect(found.every((label) => label.startsWith("__"))).toBe(true);
  });

  it("after a comma between fields", () => {
    expect(labels('define style.panel {\n  opacity = "1", __|\n}\n')).toEqual(expect.arrayContaining(CUSTOM));
  });

  it("inside `var(` in a quoted value", () => {
    const found = labels('define style.panel {\n  background_color = "var(__|)"\n}\n');
    expect(found).toEqual(expect.arrayContaining(CUSTOM));
    expect(found.every((label) => label.startsWith("__"))).toBe(true);
  });

  it("hover on a custom property key names its CSS variable", async () => {
    expect(await hoverAt(PROJECT, "__accent =", 3)).toContain("`--accent`");
  });

  it("hover on a described value in double or single quotes gives its description", async () => {
    for (const quote of ['"', "'"]) {
      const text = `define style.panel {\n  transition_property = ${quote}layout${quote}\n}\n`;
      expect(await hoverAt(text, "layout", 2)).toContain("animates any change");
    }
  });

  it("hover on `var(__name)` in a quoted value names its CSS variable", async () => {
    expect(await hoverAt(PROJECT, "var(__accent)", 6)).toContain("`--accent`");
  });
});
