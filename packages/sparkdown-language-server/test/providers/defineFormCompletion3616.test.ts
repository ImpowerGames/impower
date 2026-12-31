import { buildSVGAttributeVocabulary } from "@impower/sparkdown/src/attributes";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { describe, expect, test, vi } from "vitest";
import { type CompletionItem } from "vscode-languageserver";
import { STREAM_ENTRY_STATE_DOCS } from "../../src/utils/providers/streamElementHelp";
import { accept, completeAt } from "./braceCompletionHarness";
import { compileProject, complete } from "./completionHarness";

vi.setConfig({ testTimeout: 60_000 });

type Edit = { newText: string; range: { start: { line: number; character: number }; end: { line: number; character: number } } };

const markerAt = (source: string) => {
  const index = source.indexOf("@1");
  const before = source.slice(0, index);
  return { line: before.split("\n").length - 1, character: index - (before.lastIndexOf("\n") + 1) };
};

const acceptAtMarker = (source: string, item: CompletionItem) => {
  const cursor = markerAt(source);
  const lines = source.replace("@1", "").split("\n");
  const line = lines[cursor.line]!;
  const word = /[\p{L}\p{N}_]*$/u.exec(line.slice(0, cursor.character))![0];
  const edit = (item.textEdit as Edit | undefined) ?? {
    newText: String(item.insertText ?? item.label),
    range: { start: { line: cursor.line, character: cursor.character - word.length }, end: cursor },
  };
  const edited = lines[edit.range.start.line]!;
  lines[edit.range.start.line] = edited.slice(0, edit.range.start.character) + edit.newText + edited.slice(edit.range.end.character);
  return lines.join("\n");
};

describe("image. in a define body offers picture names (I-3616)", () => {
  const atSignProgram = compileProject(
    `define filteredimage.mia@party {\n  image = image.mia@night\n}\n`,
    [
      { name: "mia", ext: "svg", type: "image" as const },
      { name: "mia@night", ext: "svg", type: "image" as const },
    ],
  );

  const accepted = (source: string, label: string) => {
    const { items } = complete(source, { program: atSignProgram });
    const item = items.find((candidate) => candidate.label === label);
    expect(item, `${label} in ${items.map((i) => i.label).join(", ")}`).toBeDefined();
    return acceptAtMarker(source, item!);
  };

  test.each([
    ["background_image = image.@1", "background_image = image.mia@night"],
    ["background_image = image.mi@1", "background_image = image.mia@night"],
    ["background_image = image.mia@@1", "background_image = image.mia@night"],
    ["background_image = image.mia@ni@1", "background_image = image.mia@night"],
  ])("offers the @ image after image. and replaces the whole typed name: %s", (line, text) => {
    expect(accepted(`override style.card {\n  ${line}\n}\n`, "mia@night")).toBe(`override style.card {\n  ${text}\n}\n`);
  });

  test("offers the picture names inside a rule of a style define", () => {
    const labels = complete("override style.card {\n  (> text) {\n    background_image = image.mi@1\n  }\n}\n", {
      program: atSignProgram,
    }).labels;
    expect(labels).toEqual(expect.arrayContaining(["mia", "mia@night"]));
  });

  test("offers pictures with layer files and folder portraits after image. in a style define", () => {
    const ROOT = "file:///proj";
    const P = `${ROOT}/assets/Images/Portraits`;
    const files = [
      `${P}/ava.png`,
      `${P}/ava face.happy.png`,
      `${P}/ava@night.png`,
      `${P}/ava@night face.happy.png`,
      `${P}/mia/90 body.png`,
      `${P}/mia/30 face.happy.png`,
      `${ROOT}/assets/Images/office.png`,
    ];
    const compiler = new SparkdownCompiler();
    compiler.configure({
      files: [
        { uri: `${ROOT}/main.sd`, name: "main", type: "script", ext: "sd", text: "", languageId: "sparkdown", version: 1 },
        ...files.map((uri) => {
          const leaf = uri.split("/").at(-1)!;
          return { uri, type: "image", name: leaf.split(/[. ]/)[0]!, ext: "png", src: uri, version: 1 };
        }),
      ] as never,
    });
    const program = compiler.compile({ textDocument: { uri: `${ROOT}/main.sd` } }).program!;
    const labels = complete("override style.card {\n  background_image = image.@1\n}\n", { program, trigger: "." }).labels;
    expect(labels).toEqual(expect.arrayContaining(["ava", "ava@night", "mia", "office"]));
  });
});

describe("style value lists and = spacing in a define body (I-3616)", () => {
  const program = {
    context: {
      style: {
        $schema: {
          $type: "style",
          $name: "$schema",
          transition_property: ["opacity", "layout"],
          transition_easing: ["ease", "linear"],
        },
      },
    },
  } as any;

  const labelsAt = (line: string) => complete(`override style.card {\n  ${line}\n}\n`, { program }).labels;

  test("after a comma the values not yet listed are offered, and accepting one keeps the entries written", () => {
    expect(labelsAt('transition_property = "opacity, @1"')).toEqual(["layout"]);
    expect(labelsAt('transition_property = "opacity, la@1"')).toEqual(["layout"]);
    for (const typed of ["", "la"]) {
      const source = `override style.card {\n  transition_property = "opacity, ${typed}@1"\n}\n`;
      const layout = complete(source, { program }).items.find((item) => item.label === "layout")!;
      expect(acceptAtMarker(source, layout)).toBe('override style.card {\n  transition_property = "opacity, layout"\n}\n');
    }
  });

  test("a completion triggered by the equals sign inserts a space before the quoted value", () => {
    const source = "override style.card {\n  transition_easing =@1\n}\n";
    const { items } = complete(source, { program, trigger: "=" });
    expect(items.map((item) => item.label)).toEqual(expect.arrayContaining(["ease", "linear"]));
    const ease = items.find((item) => item.label === "ease")!;
    expect(acceptAtMarker(source, ease)).toBe('override style.card {\n  transition_easing = "ease"\n}\n');
  });
});

describe("other values completed straight after `=` in a define body (I-3616)", () => {
  const editOf = (item: CompletionItem | undefined) => (item?.textEdit as Edit | undefined)?.newText;

  test("a style `image` value gets a space before its quoted picture name", () => {
    const program = compileProject("override style.card {\n}\n", [{ name: "mia", ext: "svg", type: "image" as const }]);
    const { items } = complete("override style.card {\n  image =@1\n}\n", { program, trigger: "=" });
    expect(editOf(items.find((item) => item.label === "mia"))).toBe(' "mia"');
    expect(editOf(items.find((item) => item.label === "none"))).toBe(' "none"');
  });

  test("a variable named as the value gets a space before it", () => {
    const source = 'const radius = "0px"\n\noverride style.card {\n  corner =@1\n}\n';
    const program = compileProject(source.replace("@1", ""));
    const { items } = complete(source, { program, trigger: "=" });
    expect(editOf(items.find((item) => item.label === "radius"))).toBe(" radius");
  });

  test("a variable later in a value written straight after `=` gets no space", () => {
    const source = 'const radius = "0px"\n\noverride style.card {\n  corner =1 + ra@1\n}\n';
    const program = compileProject(source.replace("@1", ""));
    const { items } = complete(source, { program });
    expect(editOf(items.find((item) => item.label === "radius"))).toBe("radius");
  });
});

describe("a morph `=` typed without a space in a define body (I-3616)", () => {
  const BUNNY = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="eyelash_left eyes.open default" id="la"/>
<g data-name="eyelash_left eyes.closed" id="lc"/>
</svg>`;
  const program = {
    context: {
      morph: { $default: {} },
      image: {
        bunny: { $type: "image", $name: "bunny", uri: "file:///bunny.svg", attribute_vocabulary: buildSVGAttributeVocabulary(BUNNY) },
      },
    },
  } as any;

  test("gets a space before the value", () => {
    const [item] = completeAt(`define morph.blink {\n  layers { eyelash_left { method =| } }\n}\n`, program, "=");
    expect((item!.textEdit as any).newText).toBe(' "match"');
  });

  test("after a `;` still gets one", () => {
    const [item] = completeAt(`define morph.blink {\n  layers { eyelash_left { blend = "morph"; method =| } }\n}\n`, program, "=");
    expect((item!.textEdit as any).newText).toBe(' "match"');
  });
});

describe("@ state keys in a style define (I-3616)", () => {
  const styles = { context: { style: { bubble: { $type: "style", $name: "bubble" } } } } as any;

  test("typing @ offers `@carried` and `@latest`, written as a parenthesised rule", () => {
    const source = "override style.chat {\n  (>> bubble) {\n    @ca|\n  }\n}\n";
    const items = completeAt(source, styles, "@");
    expect(items.map((item) => String(item.label))).toEqual(expect.arrayContaining(["@carried", "@latest"]));
    const carried = items.find((item) => item.label === "@carried")!;
    expect(carried.documentation).toMatchObject({ value: STREAM_ENTRY_STATE_DOCS["carried"] });
    expect(accept(source, carried).text).toBe("override style.chat {\n  (>> bubble) {\n    (@carried) {  }\n  }\n}\n");
  });

  test("typing @ after an opening parenthesis closes the rule", () => {
    const source = "override style.chat {\n  (>> bubble) {\n    (@ca|\n  }\n}\n";
    const items = completeAt(source, styles, "@");
    const carried = items.find((item) => item.label === "@carried");
    expect(carried, items.map((item) => String(item.label)).join(", ")).toBeDefined();
    expect(accept(source, carried!).text).toBe("override style.chat {\n  (>> bubble) {\n    (@carried) {  }\n  }\n}\n");
  });
});

describe("a later timing block in a morph define (I-3616)", () => {
  const BOX = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="rim.dialogue default"><path data-name="edge" d="M0,0 L100,0 L100,50Z"/></g>
<g data-name="rim.action"><path data-name="edge" d="M0,0 L100,10 L100,40Z"/></g>
</svg>`;
  const program = {
    context: {
      morph: { $default: {} },
      image: {
        box: { $type: "image", $name: "box", uri: "file:///box.svg", attribute_vocabulary: buildSVGAttributeVocabulary(BOX) },
      },
    },
  } as any;

  test("replaces an earlier one's trigger, as the compiler does", () => {
    const config = { definitions: { builtins: { morph: {} } } };
    const twoTimings = (name: string) =>
      `define morph.${name} {\n  timing {\n    trigger = "change"\n  }\n  timing {\n    duration = 0.08\n  }\n`;
    const offersEdge = (source: string) => complete(source, { program, config }).labels.includes("edge");
    expect(offersEdge(`${twoTimings("base")}}\n\ndefine morph.shift as base {\n  keyframes {\n    (to) {\n      @0\n    }\n  }\n}\n`)).toBe(true);
    expect(offersEdge(`${twoTimings("shift")}  keyframes {\n    (to) {\n      @0\n    }\n  }\n}\n`)).toBe(true);
  });

  test("a later `trigger` in one timing block replaces an earlier one", () => {
    const config = { definitions: { builtins: { morph: {} } } };
    const triggers = (first: string, second: string) =>
      `define morph.shift {\n  timing {\n    trigger = "${first}"\n    trigger = "${second}"\n  }\n  keyframes {\n    (to) {\n      @0\n    }\n  }\n}\n`;
    const offersEdge = (source: string) => complete(source, { program, config }).labels.includes("edge");
    expect(offersEdge(triggers("change", "appear"))).toBe(true);
    expect(offersEdge(triggers("appear", "change"))).toBe(false);
  });
});

describe("the image key's documentation in a style define (I-3616)", () => {
  const config = { definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS } } as any;

  test("completing `image` shows the quoted-value documentation", () => {
    const program = compileProject("override style.card {\n}\n");
    const item = complete("override style.card {\n  im@0\n}\n", { program, config }).items.find(
      (candidate) => String(candidate.label) === "image",
    );
    expect(item).toBeDefined();
    const documentation = item!.documentation;
    const value = typeof documentation === "string" ? documentation : (documentation?.value ?? "");
    expect(value).toContain('(`"ui_box:shape.action"`), a named look, or `"none"`.');
  });
});
