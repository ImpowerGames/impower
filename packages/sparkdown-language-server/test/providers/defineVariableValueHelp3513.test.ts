// @vitest-environment node
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { describe, expect, it, vi } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { complete } from "./completionHarness";

vi.setConfig({ testTimeout: 60_000 });

const MAIN = "file:///proj/main.sd";

const VARIABLES = `const radius = "0px"
store pad = "32px"
const hero_name = "Hero"
const tint = "red"

`;

const VARIABLE_NAMES = ["radius", "pad", "hero_name", "tint"];

const config = { definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS } } as any;

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    ...config,
    files: [{ uri: MAIN, name: "main", type: "script", ext: "sd", text, languageId: "sparkdown", version: 1 }] as never,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program!;
};

const completeAt = (source: string) => {
  const text = source.replace("|", "");
  return complete(source.replace("|", "@0"), { program: compile(text), config }).items;
};

const labelsAt = (source: string) => completeAt(source).map((item) => String(item.label));

const hoverAt = async (text: string, needle: string, offsetInNeedle = 1) => {
  const documents = new SparkdownDocumentRegistry(["declarations", "references"]);
  documents.set({ textDocument: { uri: MAIN, text, version: 1, languageId: "sparkdown" } });
  const document = documents.get(MAIN)!;
  const index = text.lastIndexOf(needle);
  expect(index).toBeGreaterThanOrEqual(0);
  const hover = await getHover(
    document,
    documents.tree(MAIN),
    documents.annotations(MAIN),
    compile(text),
    config,
    document.positionAt(index + offsetInNeedle),
  );
  return (hover?.contents as { value: string } | undefined)?.value ?? "";
};

const CONFIG_ROWS = [
  ["style", "define style.card {\n  margin = ra|\n}\n"],
  ["style, in a nested rule", "define style.card {\n  (@hovered) { margin = ra| }\n}\n"],
  ["theme", "define theme.brand {\n  accent = ra|\n}\n"],
  ["animation, in a nested body", "define animation.pop {\n  timing { duration = ra| }\n}\n"],
  ["framing", "define framing.close {\n  zoom = ra|\n}\n"],
  ["stream", "define stream.log {\n  gap = ra|\n}\n"],
  ["morph", "define morph.blink {\n  duration = ra|\n}\n"],
] as const;

describe("a variable name completes in a define value (I-3513)", () => {
  for (const [kind, body] of CONFIG_ROWS) {
    it(`in a ${kind} value`, () => {
      expect(labelsAt(VARIABLES + body)).toEqual(expect.arrayContaining(VARIABLE_NAMES));
    });

    it(`in a ${kind} value, as the bare name`, () => {
      const source = VARIABLES + body;
      const item = completeAt(source).find((i) => i.label === "radius")!;
      const edit = item.textEdit as { newText: string } | undefined;
      expect(edit?.newText ?? item.insertText ?? item.label).toBe("radius");
    });

    it(`in a ${kind} value, beside the schema's own options`, () => {
      const schema = labelsAt(body);
      const withVariables = labelsAt(VARIABLES + body);
      expect(withVariables).toEqual(expect.arrayContaining(schema));
    });
  }

  it("not in a morph field read as literal text, beside an ordinary morph field", () => {
    expect(labelsAt(VARIABLES + "define morph.blink {\n  when = ra|\n}\n")).not.toContain("radius");
    expect(labelsAt(VARIABLES + "define morph.blink {\n  targets = { ra| }\n}\n")).not.toContain("radius");
    expect(labelsAt(VARIABLES + "define morph.blink {\n  duration = ra|\n}\n")).toContain("radius");
  });

  it("not after a dot", () => {
    expect(labelsAt(VARIABLES + "define style.card {\n  margin = theme.ra|\n}\n")).not.toContain("radius");
    expect(labelsAt(VARIABLES + "define morph.blink {\n  duration = theme.|\n}\n")).not.toContain("radius");
  });

  it("not a const declared inside a function", () => {
    const labels = labelsAt('function helper()\n  const inner_pad = "10px"\nend\n\n' + VARIABLES + "define style.card {\n  margin = ra|\n}\n");
    expect(labels).toContain("radius");
    expect(labels).not.toContain("inner_pad");
  });

  it("in a color and a character value, as before", () => {
    expect(labelsAt(VARIABLES + "define color.x {\n  value = ti|\n}\n")).toEqual(expect.arrayContaining(VARIABLE_NAMES));
    expect(labelsAt(VARIABLES + "define character.x {\n  name = he|\n}\n")).toEqual(expect.arrayContaining(VARIABLE_NAMES));
  });

  it("beside a schema option of the same name, the option quoted and the variable bare", () => {
    const items = completeAt('const left = "right"\n\ndefine style.card {\n  text_align = |\n}\n').filter((i) => i.label === "left");
    const written = items.map((i) => (i.textEdit as { newText: string }).newText).sort();
    expect(written).toEqual(['"left"', "left"]);
  });

  it("not inside a quoted value", () => {
    const labels = labelsAt(VARIABLES + 'define style.card {\n  margin = "ra|"\n}\n');
    expect(labels).not.toContain("radius");
  });

  it("not in a story-text literal's text, but in its braces", () => {
    expect(labelsAt(VARIABLES + "define style.card {\n  margin = @`ra|`\n}\n")).not.toContain("radius");
    expect(labelsAt(VARIABLES + "define character.x {\n  name = @`he|`\n}\n")).not.toContain("hero_name");
    expect(labelsAt(VARIABLES + "define character.x {\n  name = @`{he|}`\n}\n")).toContain("hero_name");
  });

  it("unquoted beside quoted picture names after a style's `image =`", () => {
    const items = completeAt(VARIABLES + "define image.hero {\n}\n\ndefine style.card {\n  image = |\n}\n");
    const written = (label: string) => {
      const item = items.find((i) => i.label === label);
      expect(item, `${label} in ${items.map((i) => i.label).join(", ")}`).toBeDefined();
      return (item!.textEdit as { newText: string } | undefined)?.newText ?? item!.insertText ?? String(item!.label);
    };
    expect(written("hero")).toBe('"hero"');
    expect(written("radius")).toBe("radius");
  });

  it("not inside the quotes of a style's `image =`", () => {
    expect(labelsAt(VARIABLES + 'define style.card {\n  image = "|"\n}\n')).not.toContain("radius");
  });

  for (const key of ["background_image", "margin"]) {
    it(`not inside quotes on the line after an unfinished \`${key} =\``, () => {
      expect(labelsAt(VARIABLES + `define style.card {\n  ${key} = \n  padding = "r|"\n}\n`)).not.toContain("radius");
    });

    it(`over the typed word on the line after an unfinished \`${key} =\``, () => {
      const source = VARIABLES + `define style.card {\n  ${key} = \n  padding = ra|\n}\n`;
      const item = completeAt(source).find((i) => i.label === "radius");
      expect(item).toBeDefined();
      const edit = item!.textEdit as { newText: string; range: { start: { character: number }; end: { character: number } } };
      expect(edit.newText).toBe("radius");
      expect(edit.range.start.character).toBe("  padding = ".length);
      expect(edit.range.end.character).toBe("  padding = ra".length);
    });
  }
});

const HOVER_ROWS = [
  ["style", "define style.card {\n  margin = radius\n}\n", "radius", 'const radius = "0px"'],
  ["style, in a nested rule", "define style.card {\n  (@hovered) { padding = pad }\n}\n", "pad", 'store pad = "32px"'],
  ["theme", "define theme.brand {\n  accent = tint\n}\n", "tint", 'const tint = "red"'],
  ["animation, in a nested body", "define animation.pop {\n  timing { duration = radius }\n}\n", "radius", 'const radius = "0px"'],
  ["framing", "define framing.close {\n  zoom = radius\n}\n", "radius", 'const radius = "0px"'],
  ["stream", "define stream.log {\n  gap = pad\n}\n", "pad", 'store pad = "32px"'],
  ["morph", "define morph.blink {\n  duration = radius\n}\n", "radius", 'const radius = "0px"'],
  ["color", "define color.x {\n  value = tint\n}\n", "tint", 'const tint = "red"'],
  ["character", "define character.x {\n  name = hero_name\n}\n", "hero_name", 'const hero_name = "Hero"'],
] as const;

describe("hovering a variable in a define value shows its declaration (I-3513)", () => {
  for (const [kind, body, name, declaration] of HOVER_ROWS) {
    it(`in a ${kind} value`, async () => {
      expect(await hoverAt(VARIABLES + body, name)).toContain(declaration);
    });
  }

  it("a bare word naming no variable shows no declaration", async () => {
    const value = await hoverAt(VARIABLES + "define style.card {\n  margin = nothing_here\n}\n", "nothing_here");
    expect(value).not.toMatch(/\b(const|store)\b/);
  });

  it("a field after a dot that shares a variable's name shows no declaration", async () => {
    const value = await hoverAt(VARIABLES + "define style.card {\n  margin = theme.radius\n}\n", "radius");
    expect(value).not.toContain("const radius");
  });

  it("no declaration in a morph field or list item read as literal text, beside an ordinary morph field", async () => {
    expect(await hoverAt(VARIABLES + "define morph.blink {\n  when = radius\n}\n", "radius")).not.toContain("const radius");
    expect(await hoverAt(VARIABLES + "define morph.blink {\n  targets = { radius, eyes }\n}\n", "radius")).not.toContain("const radius");
    expect(await hoverAt(VARIABLES + "define morph.blink {\n  paints {\n    - { when = radius }\n  }\n}\n", "radius")).not.toContain("const radius");
    expect(await hoverAt(VARIABLES + "define morph.blink {\n  duration = radius\n}\n", "radius")).toContain('const radius = "0px"');
  });

  it("no declaration for the first name of a dotted value in a config define, which reads no variable", async () => {
    expect(await hoverAt(VARIABLES + "define style.card {\n  margin = radius.x\n}\n", "radius")).not.toContain("const radius");
  });

  it("a key that shares a variable's name shows no declaration", async () => {
    const value = await hoverAt("const gap = 4\n\ndefine stream.log {\n  gap = 2\n}\n", "gap");
    expect(value).not.toContain("const gap");
  });

  it("the top-level declaration, not a const of the same name inside a function", async () => {
    const text = 'function helper()\n  const radius = "99px"\nend\n\n' + VARIABLES + "define style.card {\n  margin = radius\n}\n";
    expect(await hoverAt(text, "radius")).toContain('const radius = "0px"');
    const local = 'function helper()\n  const inner_pad = "10px"\nend\n\ndefine style.card {\n  margin = inner_pad\n}\n';
    expect(await hoverAt(local, "inner_pad")).not.toContain("const inner_pad");
  });

  it("a variable declared in another script", async () => {
    const OTHER = "file:///proj/vars.sd";
    const documents = new SparkdownDocumentRegistry(["declarations", "references"]);
    const text = "define style.card {\n  margin = radius\n}\n";
    documents.set({ textDocument: { uri: OTHER, text: VARIABLES, version: 1, languageId: "sparkdown" } });
    documents.set({ textDocument: { uri: MAIN, text, version: 1, languageId: "sparkdown" } });
    const scripts = new Map(
      [OTHER, MAIN].map((uri) => [
        uri,
        { annotations: documents.annotations(uri), tree: documents.tree(uri), read: (from: number, to: number) => documents.get(uri)!.read(from, to) },
      ]),
    );
    const document = documents.get(MAIN)!;
    const hover = await getHover(
      document,
      documents.tree(MAIN),
      documents.annotations(MAIN),
      compile(text),
      config,
      document.positionAt(text.indexOf("radius") + 1),
      undefined,
      () => scripts,
    );
    expect((hover?.contents as { value: string } | undefined)?.value ?? "").toContain('const radius = "0px"');
  });
});
