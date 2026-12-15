import { describe, expect, it } from "vitest";
import { BinaryProgramReader } from "../../src/program/BinaryProgramReader";
import { describeInstruction } from "../../src/program/BinaryProgramWriter";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import type { SparkProgram } from "../../src/compiler/types/SparkProgram";
import { SparkdownDocumentRegistry } from "../../src/compiler/classes/SparkdownDocumentRegistry";
import { compileScript, MAIN_URI } from "./programHarness";

const SCENE = ["scene start", "  Hi.", "end", ""].join("\n");

const declarationCode = (root: ProgramRoot): string[][] => {
  const reader = new BinaryProgramReader(root);
  return (root.declarations(MAIN_URI)?.arrays.chunks ?? []).map((chunk) =>
    [...reader.instructions(chunk)].map(({ offset }) => describeInstruction(chunk, offset, root.table)),
  );
};

const diagnosticsOf = (program: SparkProgram) =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map((d) => ({
      severity: d.severity,
      line: d.range.start.line,
      message: typeof d.message === "string" ? d.message : d.message.value,
    }));

const compiled = (...lines: string[]) => {
  const { program } = compileScript(`${lines.join("\n")}\n${SCENE}`);
  return {
    program,
    errors: diagnosticsOf(program).filter((d) => d.severity === 1),
    code: program.chunks ? declarationCode(program.chunks) : [],
  };
};

interface Pair {
  kind: string;
  name: string;
  keyword: string[];
  define: string[];
}

const PAIRS: Pair[] = [
  {
    kind: "style",
    name: "card",
    keyword: [
      "style panel {",
      "  opacity = 1",
      "}",
      "style card as panel {",
      "  text_color = white",
      "  corner = 8px",
      "  text_weight = 400",
      "  > text { text_size = 24px }",
      "  @hovered { opacity = 0.5 }",
      "  @hovered @before, @focused @before { opacity = 1 }",
      "  @screen_size(sm) { corner = 4px }",
      "}",
    ],
    define: [
      "define style.panel {",
      "  opacity = 1",
      "}",
      "define style.card as panel {",
      '  text_color = "white"',
      '  corner = "8px"',
      "  text_weight = 400",
      '  (> text) { text_size = "24px" }',
      '  (@hovered) { opacity = "0.5" }',
      "  (@hovered @before, @focused @before) { opacity = 1 }",
      '  (@screen_size(sm)) { corner = "4px" }',
      "}",
    ],
  },
  {
    kind: "animation",
    name: "pulse",
    keyword: [
      "animation pulse {",
      "  target = layer.self",
      "  keyframes {",
      "    from { opacity = 0.4 }",
      "    50% { opacity = 1 }",
      "    to { opacity = 0.4 }",
      "  }",
      "  timing { duration = 0.8; iterations = infinite }",
      "}",
    ],
    define: [
      "define animation.pulse {",
      "  target = layer.self",
      "  keyframes {",
      "    (from) { opacity = 0.4 }",
      "    (50%) { opacity = 1 }",
      "    (to) { opacity = 0.4 }",
      "  }",
      '  timing { duration = 0.8, iterations = "infinite" }',
      "}",
    ],
  },
  {
    kind: "theme",
    name: "dusk",
    keyword: ["theme dusk {", "  color = #112233", "  radius = 8px", "  scale = 2", "}"],
    define: ["define theme.dusk {", '  color = "#112233"', '  radius = "8px"', "  scale = 2", "}"],
  },
  {
    kind: "framing",
    name: "sofa",
    keyword: ["framing sofa {", "  x = 60%", "  y = 100%", "  zoom = 1.2", "}"],
    define: ["define framing.sofa {", '  x = "60%"', '  y = "100%"', "  zoom = 1.2", "}"],
  },
  {
    kind: "stream",
    name: "phone",
    keyword: ["stream phone {", "  advance = auto", "  pause = 0.6s", "  carry = 1", "  stack = bottom", "}"],
    define: [
      "define stream.phone {",
      '  advance = "auto"',
      '  pause = "0.6s"',
      "  carry = 1",
      '  stack = "bottom"',
      "}",
    ],
  },
  {
    kind: "morph",
    name: "blink",
    keyword: [
      "morph blink {",
      "  method = match",
      "  keyframes {",
      "    from { eyes { state = open; translate = 0 8px } }",
      "    to { eyes { state = eyes.closed } }",
      "  }",
      "  timing { duration = 1; delay = 0.5 }",
      "  clips { { between { eyelash-right, eyelash-top-right }; targets { a, b } } }",
      "}",
    ],
    define: [
      "define morph.blink {",
      '  method = "match"',
      "  keyframes {",
      '    (from) { eyes { state = "open", translate = "0 8px" } }',
      '    (to) { eyes { state = "eyes.closed" } }',
      "  }",
      "  timing { duration = 1, delay = 0.5 }",
      '  clips { { between { "eyelash-right", "eyelash-top-right" }, targets { "a", "b" } } }',
      "}",
    ],
  },
];

describe("define KIND.NAME { … } declares what the keyword form of the six config kinds declares", () => {
  for (const pair of PAIRS) {
    it(`\`define ${pair.kind}.${pair.name} { … }\` and \`${pair.kind} ${pair.name} { … }\``, () => {
      const keyword = compiled(...pair.keyword);
      const define = compiled(...pair.define);
      expect(keyword.errors).toEqual([]);
      expect(define.errors).toEqual([]);
      const declared = define.program.context?.[pair.kind]?.[pair.name];
      expect(declared).toBeDefined();
      expect(declared).toEqual(keyword.program.context?.[pair.kind]?.[pair.name]);
      expect(define.code).toEqual(keyword.code);
      if (pair.kind === "style") {
        expect(define.program.styles?.[pair.name]).toEqual(keyword.program.styles?.[pair.name]);
        expect(define.program.styles?.["panel"]).toEqual(keyword.program.styles?.["panel"]);
      }
    });
  }

  it("a keyframe list in `define animation.NAME` lowers as the keyword form's list does", () => {
    const keyword = compiled(
      "animation fade {",
      "  keyframes {",
      "    { offset = 0; opacity = 0 }",
      "    { offset = 1; opacity = 1 }",
      "  }",
      "}",
    );
    const define = compiled(
      "define animation.fade {",
      "  keyframes {",
      "    { offset = 0, opacity = 0 }",
      "    { offset = 1, opacity = 1 }",
      "  }",
      "}",
    );
    expect(define.errors).toEqual([]);
    expect(define.program.context?.["animation"]?.["fade"]).toEqual(keyword.program.context?.["animation"]?.["fade"]);
    expect(define.code).toEqual(keyword.code);
  });

  it("a map-shaped `keyframes` table in `define animation.NAME` is wrapped in a list as the keyword form's is", () => {
    const keyword = compiled("animation spin {", "  keyframes { rotate = 0 360deg }", "}");
    const define = compiled("define animation.spin {", '  keyframes = { rotate = "0 360deg" }', "}");
    expect(define.errors).toEqual([]);
    expect(define.program.context?.["animation"]?.["spin"]).toEqual(keyword.program.context?.["animation"]?.["spin"]);
    expect(define.program.context?.["animation"]?.["spin"]).toMatchObject({ keyframes: [{ rotate: "0 360deg" }] });
  });
});

const semanticTokens = (source: string) => {
  const registry = new SparkdownDocumentRegistry(["semantics"]);
  const uri = "file:///semantics.sd";
  registry.set({ textDocument: { uri, text: source, version: 1, languageId: "sparkdown" } });
  const found: { text: string; from: number; type?: string; modifiers?: string[] }[] = [];
  for (const cur = registry.annotations(uri)!.semantics.iter(); cur.value; cur.next()) {
    const info = (cur.value as { type: { tokenType?: string; tokenModifiers?: string[] } }).type;
    found.push({ text: source.slice(cur.from, cur.to), from: cur.from, type: info.tokenType, modifiers: info.tokenModifiers });
  }
  return found;
};

const tokenAt = (source: string, before: string, word: string) => {
  const from = source.indexOf(before) + before.length;
  return semanticTokens(source).filter((token) => token.from === from && token.text === word).map(({ type, modifiers }) => ({ type, modifiers }));
};

describe("semantic tokens in define bodies", () => {
  const STYLE = [
    "define style.card {",
    '  text_color = "white"',
    "  corner = radius",
    "  background_image = image.logo",
    "  (> text) { border_image = image.frame }",
    "  targets { layer.a, image.b + 1 }",
    "  called = make(x).y",
    "  indexed = rows[1].y",
    "}",
    "define character.hero {",
    "  portrait = image.hero",
    "  name = names.first .. names.last",
    "}",
    "",
  ].join("\n");

  it("a two-part `kind.name` value is a type and a read-only variable", () => {
    expect(tokenAt(STYLE, "background_image = ", "image")).toEqual([{ type: "type", modifiers: [] }]);
    expect(tokenAt(STYLE, "background_image = image.", "logo")).toEqual([{ type: "variable", modifiers: ["readonly"] }]);
    expect(tokenAt(STYLE, "border_image = ", "image")).toEqual([{ type: "type", modifiers: [] }]);
    expect(tokenAt(STYLE, "targets { ", "layer")).toEqual([{ type: "type", modifiers: [] }]);
    expect(tokenAt(STYLE, "portrait = ", "image")).toEqual([{ type: "type", modifiers: [] }]);
    expect(tokenAt(STYLE, "portrait = image.", "hero")).toEqual([{ type: "variable", modifiers: ["readonly"] }]);
  });

  it("field names and `kind.name` values inside `= { … }` and under bracket keys take the tokens they take in `{ … }`", () => {
    const block = 'define style.card {\n  (@hovered) {\n    text_color = "white"\n    background_image = image.logo\n  }\n}\n';
    const table = 'define style.card {\n  (@hovered) = {\n    text_color = "white",\n    ["background_image"] = image.logo\n  }\n}\n';
    const property = [{ type: "property", modifiers: [] }];
    expect(tokenAt(block, "    ", "text_color")).toEqual(property);
    expect(tokenAt(table, "    ", "text_color")).toEqual(property);
    expect(tokenAt(table, '["', "background_image")).toEqual(property);
    expect(tokenAt(table, '"] = ', "image")).toEqual(tokenAt(block, "background_image = ", "image"));
    expect(tokenAt(table, "image.", "logo")).toEqual(tokenAt(block, "image.", "logo"));
    expect(tokenAt(block, "image.", "logo")).toEqual([{ type: "variable", modifiers: ["readonly"] }]);
  });

  it("an unfinished `kind.` value gives no empty token", () => {
    const tokens = semanticTokens("define style.card {\n  background_image = image.\n}\n");
    expect(tokens.filter((token) => token.text === "image")).toEqual([expect.objectContaining({ type: "type" })]);
    expect(tokens.filter((token) => token.text === "")).toEqual([]);
  });

  it("an edit that turns a define into other code leaves its old tokens behind, as a fresh read does", () => {
    const before = 'store color = 1\ndefine style.card {\n  color = "white"\n}\n';
    const after = 'store color = 1\nfunction run()     \n  color = "white"\nend\n';
    const registry = new SparkdownDocumentRegistry(["semantics"]);
    const uri = "file:///semantics.sd";
    registry.set({ textDocument: { uri, text: before, version: 1, languageId: "sparkdown" } });
    registry.update({
      textDocument: { uri, version: 2 },
      contentChanges: [
        { range: { start: { line: 1, character: 0 }, end: { line: 1, character: 19 } }, text: "function run()     " },
        { range: { start: { line: 3, character: 0 }, end: { line: 3, character: 1 } }, text: "end" },
      ],
    } as never);
    const edited: { text: string; from: number; type?: string }[] = [];
    for (const cur = registry.annotations(uri)!.semantics.iter(); cur.value; cur.next()) {
      const info = (cur.value as { type: { tokenType?: string } }).type;
      edited.push({ text: after.slice(cur.from, cur.to), from: cur.from, type: info.tokenType });
    }
    const fresh = semanticTokens(after).map(({ text, from, type }) => ({ text, from, type }));
    expect(fresh).toContainEqual({ text: "color", from: after.indexOf('  color = "white"') + 2, type: "variable" });
    expect(edited).toEqual(fresh);
  });

  it("a path inside a larger expression or a bare word keeps its own reading", () => {
    expect(tokenAt(STYLE, "layer.a, ", "image")).not.toContainEqual({ type: "type", modifiers: [] });
    expect(tokenAt(STYLE, "name = ", "names")).not.toContainEqual({ type: "type", modifiers: [] });
    expect(tokenAt(STYLE, "corner = ", "radius")).not.toContainEqual({ type: "type", modifiers: [] });
    expect(tokenAt(STYLE, "called = make(x).", "y")).toEqual([]);
    expect(tokenAt(STYLE, "indexed = rows[1].", "y")).toEqual([]);
  });

  it("a field name in the six config kinds is a property, and in other kinds keeps its reading", () => {
    expect(tokenAt(STYLE, "  ", "text_color")).toEqual([{ type: "property", modifiers: [] }]);
    expect(tokenAt(STYLE, "(> text) { ", "border_image")).toEqual([{ type: "property", modifiers: [] }]);
    expect(semanticTokens(STYLE).filter((token) => token.text === "portrait" && token.type === "property")).toEqual([]);
  });
});

const referencesOf = (source: string) => {
  const registry = new SparkdownDocumentRegistry(["references"]);
  registry.set({ textDocument: { uri: MAIN_URI, text: source, version: 1, languageId: "sparkdown" } });
  const out: { text: string; declaration?: string; kind?: string; symbolIds?: string[] }[] = [];
  for (const cursor = registry.annotations(MAIN_URI).references.iter(); cursor.value; cursor.next()) {
    const { declaration, kind, symbolIds } = cursor.value.type;
    out.push({ text: source.slice(cursor.from, cursor.to), declaration, kind, symbolIds });
  }
  return out;
};

describe("the editor's readers see a define of the six kinds as its keyword form", () => {
  it("references name the kind's declarations, the `as` parent and the fields as the keyword form's do", () => {
    const pick = (source: string) =>
      referencesOf(source)
        .filter((r) => ["panel", "card", "text_color"].includes(r.text))
        .map(({ text, kind, symbolIds }) => ({ text, kind, symbolIds }));
    const define = pick('define style.panel { opacity = 1 }\ndefine style.card as panel { text_color = "white" }\n');
    expect(define).toContainEqual({ text: "panel", kind: "read", symbolIds: ["style.panel"] });
    expect(define).toContainEqual({ text: "card", kind: "write", symbolIds: ["style.card"] });
    expect(define).toContainEqual({ text: "text_color", kind: "write", symbolIds: ["style.card.text_color"] });
  });

  it("selector warnings in a parenthesised key are the ones the same key gets in a style block", () => {
    const codes = (...lines: string[]) =>
      Object.values(compiled("layout hud {", "  column {", "  }", "}", ...lines).program.diagnostics ?? {})
        .flat()
        .map((d) => String(d.code ?? ""))
        .filter((code) => code === "at-rule-list" || code === "showing-position")
        .sort();
    const keyword = codes("style card {", "  @hovered, @theme(dark) { opacity = 1 }", "  > text @showing(hud) { opacity = 1 }", "}");
    expect(keyword).toEqual(["at-rule-list", "showing-position"]);
    expect(codes("define style.card {", "  (@hovered, @theme(dark)) { opacity = 1 }", "  (> text @showing(hud)) { opacity = 1 }", "}")).toEqual(keyword);
  });

  it("a parenthesised key in a define of another kind is a plain key with no selector warnings", () => {
    const messages = Object.values(compiled("define character.hero {", "  (@foo) = 1", "  (a, @theme(x)) = 2", "}").program.diagnostics ?? {})
      .flat()
      .map((d) => (typeof d.message === "string" ? d.message : d.message.value));
    expect(messages.filter((m) => m.includes("@foo") || m.includes("@theme"))).toEqual([]);
  });

  it("`@showing(NAME)` in a define of another kind names nothing, so an unknown NAME is not reported", () => {
    const codes = Object.values(compiled("define character.hero {", "  (@showing(foo)) = 1", "}").program.diagnostics ?? {})
      .flat()
      .map((d) => String(d.code ?? ""));
    expect(codes).not.toContain("showing-name");
  });

  it("`@showing(NAME)` in `define animation.NAME` reports an unknown NAME as the keyword form does", () => {
    const codes = (...lines: string[]) =>
      Object.values(compiled(...lines).program.diagnostics ?? {})
        .flat()
        .map((d) => String(d.code ?? ""))
        .filter((code) => code === "showing-name");
    const keyword = codes("animation pulse {", "  @showing(foo) { opacity = 1 }", "}");
    expect(keyword).toEqual(["showing-name"]);
    expect(codes("define animation.pulse {", "  (@showing(foo)) { opacity = 1 }", "}")).toEqual(keyword);
  });

  it("each declaration is a UI span, as its keyword form is", () => {
    const spans = (...lines: string[]) => compiled(...lines).program.uiSpans?.[MAIN_URI] ?? [];
    for (const pair of PAIRS) {
      expect(spans(...pair.define), pair.kind).toHaveLength(spans(...pair.keyword).length);
    }
  });

  it("an edit far into a long define's body keeps the define's name in its fields' references, as a fresh read does", () => {
    const padding = Array.from({ length: 40 }, (_, i) => `  __pad_${i} = "${i}"`).join("\n");
    const before = `define style.panel {\n  opacity = "1"\n}\n\ndefine style.card {\n${padding}\n  text_color = "white"\n}\n`;
    const after = before.replace('text_color = "white"', 'text_align = "center"');
    const registry = new SparkdownDocumentRegistry(["references"]);
    registry.set({ textDocument: { uri: MAIN_URI, text: before, version: 1, languageId: "sparkdown" } });
    const lines = before.split("\n");
    const line = lines.findIndex((text) => text.includes("text_color"));
    const character = lines[line]!.indexOf("text_color");
    registry.update({
      textDocument: { uri: MAIN_URI, version: 2 },
      contentChanges: [
        { range: { start: { line, character }, end: { line, character: character + 'text_color = "white"'.length } }, text: 'text_align = "center"' },
      ],
    } as never);
    const edited: string[][] = [];
    for (const cursor = registry.annotations(MAIN_URI).references.iter(); cursor.value; cursor.next()) {
      if (after.slice(cursor.from, cursor.to) === "text_align") edited.push(cursor.value.type.symbolIds ?? []);
    }
    const fresh = referencesOf(after).filter((r) => r.text === "text_align").map((r) => r.symbolIds ?? []);
    expect(fresh).toContainEqual(["style.card.text_align"]);
    expect(edited).toEqual(fresh);
  });

  it("a style's `image` written as a bare word names a variable, and only a quoted name links to the picture", () => {
    const pictureReads = (source: string) =>
      referencesOf(source)
        .filter((r) => r.text === "ui_box")
        .map(({ kind, symbolIds }) => ({ kind, symbolIds }));
    const quoted = pictureReads('define style.card {\n  image = "ui_box"\n}\n');
    expect(quoted.length).toBeGreaterThan(0);
    const bare = pictureReads("define style.card {\n  image = ui_box\n}\n");
    for (const link of quoted) expect(bare).not.toContainEqual(link);
    const { program } = compileScript(`const ui_box = "ui_box"\ndefine style.card {\n  image = ui_box\n}\n${SCENE}`);
    expect(diagnosticsOf(program).filter((d) => d.severity === 1 || d.severity === 2)).toEqual([]);
  });

  it("a style's `image` inside `= { … }` declares the filtered image it declares inside `{ … }`", () => {
    const block = compiled("define style.card {", '  (@hovered) { image = "ui_box:shape.action" }', "}");
    const table = compiled("define style.card {", '  (@hovered) = { image = "ui_box:shape.action" }', "}");
    const filtered = (result: ReturnType<typeof compiled>) => result.program.context?.["filtered_image"]?.["ui_box:shape.action"];
    expect(filtered(block)).toBeDefined();
    expect(filtered(table)).toEqual(filtered(block));
  });

  it("a style's quoted `image` picture with options declares the filtered image the keyword form declares", () => {
    const keyword = compiled("style card {", "  image = ui_box:shape.action", "}");
    const define = compiled("define style.card {", '  image = "ui_box:shape.action"', "}");
    const filtered = (result: ReturnType<typeof compiled>) => result.program.context?.["filtered_image"]?.["ui_box:shape.action"];
    expect(filtered(keyword)).toBeDefined();
    expect(filtered(define)).toEqual(filtered(keyword));
  });
});

describe("a value or line these kinds cannot read is reported, never dropped", () => {
  const messages = (...lines: string[]) => compiled(...lines).errors.map((e) => [e.line, e.message]);

  it("an unquoted hex colour reports what it reports in any define, and the compile goes on", () => {
    const style = messages("define style.card {", "  background_color = #112233", "}");
    const character = messages("define character.hero {", "  color = #112233", "}");
    expect(character).toEqual([[1, "Initial value must be a number, string, boolean, or reference"]]);
    expect(style).toEqual(character);
  });

  it("a call written as a value reports the define value rule", () => {
    expect(messages("define animation.spin {", "  rotate = scaleX(-1)", "}")).toContainEqual([1, "Initial value must be a number, string, boolean, or reference"]);
  });

  it("a hyphenated name inside a parenthesised block reports an error on its line", () => {
    const found = messages("define style.card {", "  (> text) {", '    text-color = "#ffd166"', "  }", "}");
    expect(found.map(([line]) => line)).toContain(2);
  });

  it("a rule key written without parentheses reports that a field was expected", () => {
    expect(messages("define style.card {", '  > text { text_color = "#fff" }', "}")).toEqual([
      [1, "Expected a field here: `key = value`, `key { … }` or `(key) { … }`."],
    ]);
  });

  it("a line that is not a field reports once and adds nothing of the line", () => {
    const result = compiled("define style.card {", '  & >> text { opacity = "0.5" }', "}");
    expect(result.errors.map((e) => [e.line, e.message])).toEqual([
      [1, "Expected a field here: `key = value`, `key { … }` or `(key) { … }`."],
    ]);
    expect(result.program.context?.["style"]?.["card"]).not.toHaveProperty("text");
  });

  it("a computed `[…]` key reports an error where a quoted one is read as its text", () => {
    const computed = "A key here is read as written, so a computed `[…]` key cannot be read.";
    expect(messages("define style.card {", '  [k] = "white"', "}")).toEqual([[1, computed]]);
    expect(messages("define style.card {", '  [k] { opacity = "0.5" }', "}")).toEqual([[1, computed]]);
    expect(messages("define theme.dusk {", '  t = { [k] = "white" }', "}")).toEqual([[1, computed]]);
    const quoted = compiled("define style.card {", '  ["k"] = "white"', "}");
    expect(quoted.errors).toEqual([]);
    expect(quoted.program.context?.["style"]?.["card"]).toMatchObject({ k: "white" });
  });
});

const STORED = ["store", "read", "write"] as const;

type Compiled = ReturnType<typeof compiled>;

const errorsBeyond = (result: Compiled, empty: Compiled) =>
  result.errors.filter((error) => !empty.errors.some((e) => e.line === error.line && e.message === error.message));

describe("stored properties and methods in the six config kinds", () => {
  for (const pair of PAIRS) {
    const empty = () => compiled(`define ${pair.kind}.probe {`, "}");
    for (const modifier of STORED) {
      it(`a \`${modifier}\` line in \`define ${pair.kind}.NAME\` reports one error naming the kind and adds no entry`, () => {
        const result = compiled(`define ${pair.kind}.probe {`, `  ${modifier} speed = 1`, "}");
        const bare = empty();
        const errors = errorsBeyond(result, bare);
        expect(errors).toHaveLength(1);
        expect(result.errors).toHaveLength(bare.errors.length + 1);
        expect(errors[0]!.line).toBe(1);
        expect(errors[0]!.message).toContain(pair.kind);
        expect(errors[0]!.message).toContain(modifier);
        expect(result.program.context?.[pair.kind]?.["probe"]).toBeDefined();
        expect(result.program.context?.[pair.kind]?.["probe"]).toEqual(bare.program.context?.[pair.kind]?.["probe"]);
        expect(result.code).toEqual(bare.code);
      });
    }

    it(`a method in \`define ${pair.kind}.NAME\` reports one error naming the kind`, () => {
      const result = compiled(`define ${pair.kind}.probe {`, "  go()", "    return 1", "  end", "}");
      const bare = empty();
      const errors = errorsBeyond(result, bare);
      expect(errors).toHaveLength(1);
      expect(result.errors).toHaveLength(bare.errors.length + 1);
      expect(errors[0]!.line).toBe(1);
      expect(errors[0]!.message).toContain(pair.kind);
      expect(errors[0]!.message).toContain("method");
    });
  }
});
