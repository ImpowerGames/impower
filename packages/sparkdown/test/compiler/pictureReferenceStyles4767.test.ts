import { describe, expect, test } from "vitest";
import grammar from "../../language/sparkdown.language-grammar.json";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { buildDefinesContext, compiledStylesOf, declaredStylesOf, mergedStyles, shownStyleOrigins } from "../../src/compiler/context";
import { readRuntimeDefine } from "../../src/compiler/context/buildContextFromStory";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import { collectStylePictures } from "../../src/compiler/syntax";
import type { File } from "../../src/compiler/types/programTypes";
import { ChunkStore } from "../../src/program/ChunkStore";
import { fixedHost } from "../engineUnderTest";
import { coded, reportText } from "../reportText";
import { treeScopes, vscodeScopes } from "../textmate-conformance/engineScopes";
import { vmBackendUnderTest } from "../vmUnderTest";

const uri = "file:///project/main.sd";

const lines = (...rows: string[]) => [...rows, ""].join("\n");

const svg = (name: string, ...layers: string[]): File => ({
  uri: `file:///project/assets/${name}.svg`,
  type: "image",
  name,
  ext: "svg",
  src: `/file:/local/assets/${name}.svg`,
  data: `<svg xmlns="http://www.w3.org/2000/svg">${layers.map((layer) => `<g data-name="${layer}"/>`).join("")}</svg>`,
});

const FACES = ["face.happy default", "face.sad"];

const FILES = [
  svg("ui_box", "shape.dialogue default", "shape.action", "header.on"),
  svg("mia", ...FACES),
  svg("mia@night", ...FACES),
  svg("paper", "sheet"),
];

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri, type: "script", name: "main", ext: "sd", version: 1, languageId: "sparkdown", text }, ...FILES],
  });
  return compiler.compile({ textDocument: { uri } }).program;
};

const reportsOf = (text: string, program = compile(text)) =>
  (program.diagnostics?.[uri] ?? []).map((diagnostic) => {
    const { start, end } = diagnostic.range;
    return { written: text.split("\n")[start.line]!.slice(start.character, end.character), message: reportText(diagnostic) };
  });

const BOXED = lines("replace layout textbox {", "  frame {", "    box { image }", "    slot { dialogue | action }", "  }", "}");

const SCENE = lines("scene start", "  Hello.", "end");

const boxStyle = (rest: string, action: string) =>
  lines("define style.box {", `  image = ${rest}`, `  (@showing(action)) { image = ${action} }`, "}");

const inLayout = (element: string) => lines("layout hud {", `  ${element}`, "}") + SCENE;

const inStyle = (property: string, value: string) => lines("define style.box {", `  ${property} = ${value}`, "}") + SCENE;

const PICTURE_PROPS = ["image", "background_image", "bg_image", "backgroundImage", "bgImage"];

const BACKGROUND_WARNING = coded("options-on-background-image");

const lookNames = (program: ReturnType<typeof compile>) =>
  Object.keys(program.context?.["filteredimage"] ?? {}).filter((name) => name.includes(":"));

describe("a style's `image` takes a picture reference (I-4767)", () => {
  const text = BOXED + boxStyle("image.ui_box", "image.ui_box:shape.action") + SCENE;

  test("it compiles with no diagnostic and holds the picture", () => {
    const program = compile(text);
    expect(reportsOf(text, program)).toEqual([]);
    expect(program.context?.["style"]?.["box"]).toMatchObject({
      image: { $type: "image", $name: "ui_box" },
      "@showing(action)": { image: { $type: "filteredimage", $name: "ui_box:shape.action" } },
    });
    expect(lookNames(program)).toEqual(["ui_box:shape.action"]);
  });

  test("its pictures and its conditions are listed as the quoted spelling's are", () => {
    const written = compile(text);
    const quoted = compile(BOXED + boxStyle('"ui_box"', '"ui_box:shape.action"') + SCENE);
    expect(collectStylePictures(written.context?.["style"])).toEqual({ box: ["ui_box", "ui_box:shape.action"] });
    expect(collectStylePictures(written.context?.["style"])).toEqual(collectStylePictures(quoted.context?.["style"]));
    expect(written.styleImages).toEqual({ box: { showing: ["action"], always: true } });
    expect(written.styleImages).toEqual(quoted.styleImages);
  });
});

describe("a background takes a picture without options (I-4767)", () => {
  test.each([
    ["a style's reference", inStyle("background_image", "image.mia@night:face.sad"), "mia@night:face.sad"],
    ["an inline reference", inLayout("panel #background_image=image.mia:sad"), "mia:sad"],
    ["a quoted name with a variant", inStyle("background_image", '"mia@night:face.sad"'), "mia@night:face.sad"],
  ])("%s with options gets the warning", (_, text, written) => {
    expect(reportsOf(text)).toEqual([{ written, message: BACKGROUND_WARNING }]);
  });

  test("a reference without options gets none", () => {
    for (const text of [inStyle("background_image", "image.mia@night"), inLayout("panel #background_image=image.mia@night")]) {
      expect(reportsOf(text), text).toEqual([]);
    }
  });
});

describe("an inline picture reference is coloured as a style's is (I-4767)", () => {
  test.each(["image.ui_box", "image.ui_box:shape.action", "image.mia@night:face.sad"])("`%s`", async (reference) => {
    const scopesOf = async (text: string) => {
      const [vscode, tree] = [await vscodeScopes(grammar, text), treeScopes(grammar, text)];
      expect(tree).toEqual(vscode);
      const at = text.indexOf(reference);
      return vscode.slice(at, at + reference.length).map((scopes) => scopes.split(" ").at(-1));
    };
    const styled = await scopesOf(lines("define style.box {", `  image = ${reference}`, "}"));
    expect(new Set(styled).size).toBeGreaterThan(1);
    for (const property of PICTURE_PROPS) {
      expect(await scopesOf(lines("layout hud {", `  badge #${property}=${reference} { image }`, "}")), property).toEqual(styled);
    }
  });
});

describe("an inline prop takes a picture reference (I-4767)", () => {
  test("`#image` holds the picture and declares its look", () => {
    const text = inLayout("badge #image=image.ui_box:shape.action { image }");
    const program = compile(text);
    expect(reportsOf(text, program)).toEqual([]);
    expect(JSON.stringify(program.sparkle?.layouts?.["hud"])).toContain('{"$type":"filteredimage","$name":"ui_box:shape.action"}');
    expect(lookNames(program)).toEqual(["ui_box:shape.action"]);
    expect(program.styleImages).toEqual({ badge: {} });
  });

  test("an unknown picture and an unknown option are reported as a style's are", () => {
    for (const value of ["image.nobody:face.sad", "image.mia:face.angry"]) {
      const styled = reportsOf(BOXED + lines("define style.box {", `  image = ${value}`, "}") + SCENE);
      expect(styled, value).toHaveLength(1);
      expect(reportsOf(inLayout(`badge #image=${value} { image }`)), value).toEqual(styled);
    }
  });

  test.each([
    ["image.ui_box.shape.action", ".shape.action", coded("dot-before-picture-options")],
    ["image.ui_box:shape.action.extra", ".", coded("second-dot-in-picture-option", { option: "shape.action" })],
    ["image.ui_box:action.", ".", coded("unfinished-picture-option", { mark: "." })],
    ["image.ui_box::shape.action", ":", coded("unfinished-picture-option", { mark: ":" })],
    ["image.ui_box:shape.action-extra", "-extra", coded("unread-picture-text", { text: "-extra" })],
    ["image.ui_box[[a b]]", "[[a b]]", coded("unread-picture-text", { text: "[[a b]]" })],
  ])("a mistyped `%s` is reported where it goes wrong, on a picture and on a background", (value, written, message) => {
    for (const property of PICTURE_PROPS) {
      const found = reportsOf(inLayout(`badge #${property}=${value} { image }`));
      expect(found.filter(({ message }) => message !== BACKGROUND_WARNING), property).toEqual([{ written, message }]);
    }
  });

  test("a `:` with no option after it is an error on the `:`", () => {
    for (const element of ["badge #image=image.ui_box:", "panel #background_image=image.paper:", "badge #image=image.ui_box:shape.action:"]) {
      expect(reportsOf(inLayout(element)).map(({ written }) => written), element).toEqual([":"]);
    }
  });

  test("a prop that takes no picture keeps its word as text", () => {
    const text = inLayout("badge #text_shadow=image.ui_box:shape.action");
    expect(JSON.stringify(compile(text).sparkle?.layouts?.["hud"])).toContain('"value":"image.ui_box:shape.action"');
  });

  test("a bound `#image` stays refused", () => {
    const text = inLayout("badge #image={image.mia:face.sad} { image }");
    expect(reportsOf(text).map(({ message }) => message)).toEqual([coded("bound-image-prop")]);
  });
});

const named = (value: unknown): unknown => {
  if (value === null || typeof value !== "object") return value;
  if ("$name" in value && Object.keys(value).length === 2) return value.$name;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !key.startsWith("$")).map(([key, field]) => [key, named(field)]));
};

const heldBy = (program: ReturnType<typeof compile>) => new ChunkStore().runtimeDefines(program.chunks!);

const boxesIn = (text: string) => {
  const program = compile(text + SCENE);
  const playing = mergedStyles(compiledStylesOf(program), declaredStylesOf(heldBy(program)) ?? {});
  return [program.context?.["style"]?.["box"], playing["box"]];
};

const boxOf = (text: string) => boxesIn(text).map((style) => JSON.stringify(named(style)));

const bothHold = (style: object) => [JSON.stringify(style), JSON.stringify(style)];

describe("an inline picture reference has a style's semantic tokens (I-4767)", () => {
  const tokensOf = (text: string) => {
    const registry = new SparkdownDocumentRegistry(["semantics"]);
    registry.add({ textDocument: { uri, languageId: "sparkdown", version: 1, text } });
    const tokens: { text: string; type: unknown }[] = [];
    registry.annotations(uri).semantics.between(text.indexOf("=") + 1, text.indexOf("}"), (from, to, { type }) => {
      tokens.push({ text: text.slice(from, to), type });
    });
    return tokens;
  };

  test.each(["image.paper", "image.ui_box:shape.action", "image.mia@night:face.sad"])("`%s`", (reference) => {
    const styled = tokensOf(inStyle("image", reference));
    expect(styled.map(({ text }) => text)).toEqual(["image", reference.slice("image.".length).split(":")[0]]);
    for (const property of PICTURE_PROPS) expect(tokensOf(inLayout(`panel #${property}=${reference}`))).toEqual(styled);
  });
});

describe("a reference replaces an inherited picture as a quoted name does (I-4767)", () => {
  const spellings: [string, (name: string) => string][] = [
    ["the name in quotes", (name) => `"${name}"`],
    ["a reference", (name) => `image.${name}`],
  ];
  const pictures = ["paper", "ui_box:shape.dialogue"];
  const cases = spellings.flatMap(([spelling, write]) => pictures.map((picture) => ({ spelling, write, picture })));

  const themed = (property: string, day: string, night: string) =>
    lines("define style.box {", `  ${property} = ${day}`, "  (@theme(dark)) {", `    ${property} = ${night}`, "  }", "}");

  const override = (...rows: string[]) => lines("override style.box {", ...rows, "}");

  test.each(cases)("$spelling, $picture, drops the dark picture it overrides", ({ write, picture }) => {
    for (const property of ["image", "background_image"]) {
      const base = themed(property, write("ui_box"), write("ui_box:shape.action"));
      expect(boxOf(base + override(`  ${property} = ${write(picture)}`))).toEqual(bothHold({ [property]: picture }));
    }
  });

  test.each(cases)("$spelling, $picture, drops it inside a nested block", ({ write, picture }) => {
    const base = lines(
      "define style.box {",
      "  (>> part) {",
      `    image = ${write("ui_box")}`,
      "    (@theme(dark)) {",
      `      image = ${write("ui_box:shape.action")}`,
      "    }",
      "  }",
      "}",
    );
    expect(boxOf(base + override("  (>> part) {", `    image = ${write(picture)}`, "  }"))).toEqual(bothHold({ ">> part": { image: picture } }));
  });

  test.each(cases)("$spelling, $picture, drops a dark picture a variable gave", ({ write, picture }) => {
    const base = 'store night = "ui_box:shape.action"\n' + themed("image", write("ui_box"), "night");
    expect(boxOf(base + override(`  image = ${write(picture)}`))).toEqual(bothHold({ image: picture }));
  });

  test.each(cases)("$spelling, $picture, keeps the dark picture the override writes", ({ write, picture }) => {
    const base = themed("image", write("ui_box"), write("ui_box:shape.action"));
    const rows = [`  image = ${write("paper")}`, "  (@theme(dark)) {", `    image = ${write(picture)}`, "  }"];
    expect(boxOf(base + override(...rows))).toEqual(bothHold({ image: "paper", "@theme(dark)": { image: picture } }));
  });

  test("an edit from one spelling to another compiles as a fresh compile does", () => {
    const scripts = ['"ui_box"', "image.ui_box:shape.action", "image.paper", '"ui_box:shape.action"', "image.ui_box"].map(
      (value) => themed("image", "image.ui_box", "image.ui_box:shape.action") + override(`  image = ${value}`) + inLayout(`image #image=${value.replaceAll('"', "")}`),
    );
    const compiler = new SparkdownCompiler();
    const script = { uri, type: "script", name: "main", ext: "sd", languageId: "sparkdown" };
    compiler.configure({ files: [{ ...script, version: 1, text: scripts[0]! }, ...FILES] });
    compiler.compile({ textDocument: { uri } });
    scripts.slice(1).forEach((text, i) => {
      const before = scripts[i]!.split("\n");
      const range = { start: { line: 0, character: 0 }, end: { line: before.length - 1, character: before.at(-1)!.length } };
      compiler.updateDocument({ textDocument: { uri, version: i + 2 }, contentChanges: [{ range, text }] });
      const edited = compiler.compile({ textDocument: { uri } }).program;
      const fresh = compile(text);
      expect(edited.context?.["style"]).toEqual(fresh.context?.["style"]);
      expect(lookNames(edited)).toEqual(lookNames(fresh));
      expect(reportsOf(text, edited)).toEqual(reportsOf(text, fresh));
    });
  });
});

describe("an override with a reference replaces what the field held in the running game (I-4767)", () => {
  const FRAMED = lines("define image.framed {", '  src = "framed.png"', "}");
  const fields = [
    ["{ x = 1 }", "a { x = 2 }"],
    ["image.framed", "a = image.framed"],
    ["image.framed", 'a { src = "other.png" }'],
  ];

  test.each(fields.flatMap(([kind, held]) => ["paper", "ui_box:shape.action"].map((picture) => ({ kind, held, picture }))))(
    "`$held` over `$kind`, with $picture",
    ({ kind, held, picture }) => {
      const looks = lines("define look {", `  a: any = ${kind}`, "}", "define look.base {", `  ${held}`, "}");
      const written = { $type: picture.includes(":") ? "filteredimage" : "image", $name: picture };
      for (const [overridden, name, ...path] of [["look.base", "base", "base", "a"], ["look", "$default", "a"]]) {
        const program = compile(FRAMED + looks + lines(`override ${overridden} {`, `  a = image.${picture}`, "}") + SCENE);
        expect(program.diagnostics?.[uri] ?? []).toEqual([]);
        for (const tables of [program.context, buildDefinesContext(heldBy(program))]) {
          expect(tables?.["look"]?.[name!].a).toEqual(written);
        }
        const { vm } = vmBackendUnderTest.create(program.chunks!, fixedHost());
        expect(vm.defineOf(["look", ...path])).toEqual({ ok: false, failure: { kind: "notDefined" } });
      }
    },
  );

  const pictures = ["paper", "ui_box:shape.action"];
  test.each(
    fields.flatMap(([kind, held]) =>
      ["const", "store"].flatMap((store) => pictures.map((picture) => ({ kind, held, store, picture }))),
    ),
  )(
    "`$held` over `$kind`, in a definition that a `$store` field holds, with $picture",
    ({ kind, held, store, picture }) => {
      const looks = lines("define look {", `  a: any = ${kind}`, "}", "define look.base {", `  ${held}`, "}");
      const holder = lines("define hold {", `  ${store === "store" ? "store " : ""}slot: any = look.base`, "}", "define hold.it {", "  slot = look.base", "}");
      const given = lines("override hold.it {", "  slot {", `    a = image.${picture}`, "  }", "}");
      const program = compile(FRAMED + looks + holder + given + SCENE);
      expect(program.diagnostics?.[uri] ?? []).toEqual([]);
      const written = { $type: picture.includes(":") ? "filteredimage" : "image", $name: picture };
      for (const tables of [program.context, buildDefinesContext(heldBy(program))]) {
        expect(tables?.["hold"]?.["it"].slot.a).toEqual(written);
      }
      const { vm } = vmBackendUnderTest.create(program.chunks!, fixedHost());
      expect(vm.defineOf(["hold", "it", "slot", "a"])).toEqual({ ok: false, failure: { kind: "notDefined" } });
    },
  );

  const played = (look: string, slot: string, write: string) => {
    const program = compile(
      lines("define look {", `  store a: any = ${look}`, "  store n = 1", "}", "define look.base {", `  a = ${look}`, "}") +
        lines("define hold {", "  store slot: any = look.base", "}", "define hold.it {", "  slot {", `    ${slot}`, "  }", "}") +
        lines("store copy: any = nil", "store kind: any = nil", "scene start", "  One.", `  & hold.it.slot.a = ${write}`) +
        lines("  & copy = new hold.it { slot = { n = 3 } }", '  & kind = copy.slot.a["$type"]', "  Two.", "end"),
    );
    expect(program.diagnostics?.[uri] ?? []).toEqual([]);
    const { vm } = vmBackendUnderTest.create(program.chunks!, fixedHost());
    vm.run();
    vm.run();
    const saved = vm.toSave("");
    if (!saved.ok) throw new Error("no save");
    const { vm: loaded } = vmBackendUnderTest.create(program.chunks!, fixedHost());
    expect(loaded.loadSave(saved.save).ok).toBe(true);
    return {
      held: [vm, loaded].map((story) => buildDefinesContext(story.defines())["hold"]!["it"]),
      kind: vm.global("kind"),
    };
  };

  test("a picture that a scene puts in a held definition stays whole, in a copy and in a save too", () => {
    const { held, kind } = played("image.ui_box:shape.dialogue", "n = 2", "image.ui_box:shape.action");
    const action = { $type: "filteredimage", $name: "ui_box:shape.action" };
    expect(held).toMatchObject([{ slot: { a: action } }, { slot: { a: action } }]);
    expect(kind).toEqual({ ok: true, value: "filteredimage" });
  });

  test("a table that a scene puts over the picture a block gave stays whole", () => {
    const { held } = played("{ x = 1 }", "a = image.ui_box:shape.action", "{ x = 1 }");
    expect(held[0]).toMatchObject({ slot: { a: { x: 1 } } });
  });
});

describe("a table over a picture with options replaces it, as it replaces a text (I-4767)", () => {
  const LOOK = "image.ui_box:shape.action";
  const kind = (value: string) => lines("define look {", `  a: any = ${value}`, "}");
  const base = lines("define look.base {", `  a = ${LOOK}`, "}");
  const hold = (slot: string) => lines("define hold {", `  store slot: any = ${slot}`, "}");
  const given = (head: string, ...rows: string[]) => lines(`${head} {`, ...rows, "}");
  const routes: [string, (table: string) => string, string[]][] = [
    ["an override of the definition", (table) => kind(LOOK) + base + given("override look.base", `  a = ${table}`), ["look", "base", "a"]],
    ["an override of the kind", (table) => kind(LOOK) + given("override look", `  a = ${table}`), ["look", "$default", "a"]],
    ["a definition of the kind", (table) => kind(LOOK) + given("define look.base", `  a = ${table}`), ["look", "base", "a"]],
    ["a definition that inherits", (table) => kind("7") + base + given("define look.sub as base", `  a = ${table}`), ["look", "sub", "a"]],
    [
      "an override of a block",
      (table) => hold("{ n = 1 }") + given("define hold.it", `  slot { a = ${LOOK} }`) + given("override hold.it", `  slot { a = ${table} }`),
      ["hold", "it", "slot", "a"],
    ],
    [
      "a definition that holds another",
      (table) => kind(LOOK) + base + hold("look.base") + given("define hold.it", `  slot { a = ${table} }`),
      ["hold", "it", "slot", "a"],
    ],
  ];

  test.each(routes)("%s", (_, write, path) => {
    for (const [table, expected] of [["{ y = 2 }", { y: 2 }], ["{}", {}]] as const) {
      const program = compile(write(table) + SCENE);
      expect(program.diagnostics?.[uri] ?? []).toEqual([]);
      for (const tables of [program.context, buildDefinesContext(heldBy(program))]) {
        expect(path.reduce<any>((held, key) => held[key], tables)).toEqual(expected);
      }
    }
  });

  test("a table that only clears a field leaves nothing of the picture", () => {
    for (const [table, left] of [["{ x = nil }", {}], ['{ ["$name"] = nil }', {}], ['{ ["$name"] = nil, y = 2 }', { y: 2 }]] as const) {
      const program = compile(kind("7") + base + given("override look.base", `  a = ${table}`) + SCENE);
      expect(program.diagnostics?.[uri] ?? []).toEqual([]);
      for (const tables of [program.context, buildDefinesContext(heldBy(program))]) {
        expect(tables?.["look"]?.["base"].a).toEqual(left);
      }
    }
  });

  test.each([
    ['{ ["$name"] = "a:b", x = 1 }', { $name: "a:b", x: 1 }],
    ['{ ["$type"] = "custom", ["$name"] = "a:b" }', { $type: "custom", $name: "a:b" }],
    ['{ ["$type"] = "filteredimage", ["$name"] = "a:b", x = 1 }', { $type: "filteredimage", $name: "a:b", x: 1 }],
  ])("`%s` names no picture, so a table joins it", (table, held) => {
    const program = compile(kind(table) + given("override look", "  a = { y = 2 }") + SCENE);
    for (const tables of [program.context, buildDefinesContext(heldBy(program))]) {
      expect(tables?.["look"]?.["$default"].a).toEqual({ ...held, y: 2 });
    }
  });
});

describe("a nested block over a style's picture replaces it, as it replaces a quoted name (I-4767)", () => {
  const FRAMED = lines("define image.framed {", '  src = "framed.png"', "}");
  const block = lines("define style.box {", "  image {", '    color = "red"', "  }", "}");

  test.each(['"paper"', "image.paper", "image.framed", "image.ui_box:shape.action"])("`%s`", (picture) => {
    const own = lines("define style.box {", `  image = ${picture}`, "}");
    const kind = lines("override style {", `  image = ${picture}`, "}");
    for (const text of [own + block.replace("define", "override"), kind + block]) {
      expect(boxesIn(FRAMED + text).map((box) => box.image)).toEqual([{ color: "red" }, { color: "red" }]);
    }
  });

  const STORED = lines('store shade = "red"', "store strength = 0.5");
  const stored = (head: string, ...rows: string[]) => lines(`${head} {`, "  image {", ...rows.map((row) => `    ${row}`), "  }", "}");
  const COLOURED = "color = shade";
  const FADED = stored("override style", "opacity = strength");

  const heldBox = (defines: ReturnType<typeof heldBy>) => (buildDefinesContext(defines)["style"] as Record<string, any> | undefined)?.["box"];

  const inside = (value: unknown, path: readonly string[]): unknown =>
    path.reduce((held, key) => (held as Record<string, unknown> | undefined)?.[key], value);

  const begun = (text: string, scene: string, codes: string[] = []) => {
    const program = compile(FRAMED + STORED + text + scene);
    expect((program.diagnostics?.[uri] ?? []).map(({ code }) => code)).toEqual(codes);
    const { vm } = vmBackendUnderTest.create(program.chunks!, fixedHost());
    vm.run();
    const saved = vm.toSave("");
    if (!saved.ok) throw new Error("no save");
    const { vm: loaded } = vmBackendUnderTest.create(program.chunks!, fixedHost());
    expect(loaded.loadSave(saved.save).ok).toBe(true);
    return [vm, loaded].map((story) => ({
      story,
      shown: (path: string[]) => {
        const defines = story.defines();
        return {
          held: inside(heldBox(defines), path),
          drawn: inside(mergedStyles(compiledStylesOf(program), declaredStylesOf(defines) ?? {})["box"], path),
          definition: story.defineOf(["style", "box", ...path]),
        };
      },
    }));
  };

  const playing = (text: string, path = ["image"], scene = SCENE, codes: string[] = []) => begun(text, scene, codes).map(({ shown }) => shown(path));

  const placed = (picture: string, head: string) => lines(`${head} {`, `  image = ${picture}`, "}");
  const routes: [string, (picture: string) => string, object][] = [
    ["an override of a style", (picture) => placed(picture, "define style.box") + stored("override style.box", COLOURED), { color: "red" }],
    [
      "an override of a style, over a block of every style",
      (picture) => FADED + placed(picture, "define style.box") + stored("override style.box", COLOURED),
      { opacity: 0.5, color: "red" },
    ],
    ["a style, over the picture of every style", (picture) => placed(picture, "override style") + stored("define style.box", COLOURED), { color: "red" }],
    ["a style that inherits", (picture) => placed(picture, "define style.frame") + stored("define style.box as frame", COLOURED), { color: "red" }],
  ];

  test.each(
    routes.flatMap(([route, write, image]) =>
      ['"ui_box:shape.action"', "image.framed", "image.ui_box:shape.action"].flatMap((picture) =>
        (write(picture).startsWith(FADED) ? [true] : [false, true]).map((isStored) => ({ route, write, image, picture, isStored })),
      ),
    ),
  )("in play, $route, over $picture (stored: $isStored)", ({ write, image, picture, isStored }) => {
    const text = isStored ? lines(`store pic = ${picture}`) + write("pic") : write(picture);
    const expected = { held: image, drawn: image, definition: { ok: false, failure: { kind: "notDefined" } } };
    expect(playing(text)).toEqual([expected, expected]);
  });

  const MADE = lines("define hold {", "  store pic: any = image.framed", "}", "define hold.it {", '  pic { src = "other.png" }', "}");
  const OTHER = { $type: "image", $name: "framed", src: "other.png" };
  const pictures: [string, string, object, object][] = [
    ["a reference", "store pic: any = image.framed", { $type: "image", $name: "framed" }, { type: "image", name: "framed" }],
    ["a changed definition", "store pic: any = hold.it.pic", OTHER, { type: "image", name: "framed" }],
    ["a table made from a definition", 'store pic = new image.framed { src = "other.png" }', OTHER, { type: "image", name: "framed" }],
    ["a table made from the kind", 'store pic = new image { src = "other.png" }', { $type: "image", $name: null, src: "other.png" }, { type: null, name: "image" }],
  ];
  const LITERAL = 'color = "red"';
  const labelled = (text: string) => text.replace(/ \{\n([^]*)\n\}\n$/, (_, rows: string) => ` {\n  label {\n${rows}\n  }\n}\n`);
  const besideValue = (text: string) => text.replace(" {", " {\n  color = shade");
  const covering: [string, (row: string) => string, object?][] = [
    ["an override of the style", (row) => placed("pic", "define style.box") + stored("override style.box", row)],
    ["an override of the style, over a block of every style", (row) => FADED + placed("pic", "define style.box") + stored("override style.box", row), { opacity: 0.5 }],
    ["a second override of every style", (row) => placed("pic", "override style") + stored("override style", row) + lines("define style.box {", "  color = shade", "}")],
    ["the style's own block", (row) => placed("pic", "override style") + stored("define style.box", row)],
    ["the style's own block, beside a value", (row) => placed("pic", "override style") + besideValue(stored("define style.box", row))],
    ["a style that inherits", (row) => placed("pic", "define style.frame") + stored("define style.box as frame", row)],
    ["a block in a block", (row) => labelled(placed("pic", "override style")) + labelled(stored("define style.box", row))],
    ["a block in a block, beside a value", (row) => labelled(placed("pic", "override style")) + besideValue(labelled(stored("define style.box", row)))],
  ];
  const pathIn = (text: string) => (text.includes("label {") ? ["label", "image"] : ["image"]);

  test.each(pictures.flatMap(([kind, declared]) => covering.map(([route, write, faded]) => ({ kind, declared, route, write, faded }))))(
    "in play, a block replaces $kind: $route",
    ({ declared, write, faded }) => {
      const image = { ...faded, color: "red" };
      for (const row of [COLOURED, LITERAL]) {
        const text = write(row);
        for (const { held, drawn, definition } of playing(MADE + lines(declared) + text, pathIn(text))) {
          expect(drawn).toEqual(image);
          expect(definition.ok).toBe(false);
          if (row === COLOURED) expect(held).toEqual(image);
        }
      }
    },
  );

  const covered: [string, (row: string) => string][] = [
    ["an override of the style", (row) => stored("define style.box", row) + placed("pic", "override style.box")],
    ["a second override of every style", (row) => stored("override style", row) + placed("pic", "override style") + stored("define style.box", COLOURED).replace("image", "label")],
    ["the style's own picture", (row) => stored("override style", row) + placed("pic", "define style.box")],
    ["a style that inherits", (row) => stored("define style.frame", row) + placed("pic", "define style.box as frame")],
    ["a block in a block", (row) => labelled(stored("override style", row)) + labelled(placed("pic", "define style.box"))],
  ];

  test.each(pictures.flatMap(([kind, declared, picture, name]) => covered.map(([route, write]) => ({ kind, declared, picture, name, route, write }))))(
    "in play, $kind replaces a block: $route",
    ({ declared, picture, name, route, write }) => {
      const isEverywhere = route === "a second override of every style";
      for (const row of ["opacity = strength", "opacity = 0.5"]) {
        const text = write(row);
        const seen = playing(MADE + lines(declared) + text, isEverywhere ? ["image"] : pathIn(text));
        for (const { held, drawn, definition } of seen) {
          expect(drawn).toEqual(picture);
          expect(held).toEqual(picture);
          if (!isEverywhere) expect(definition).toEqual({ ok: true, ...name });
        }
      }
    },
  );

  test.each(pictures)("in play, %s replaces the picture of a scheme too", (_, declared, picture) => {
    const text =
      lines("store dark: any = image.framed", "define style.box {", "  image { opacity = strength }", "  (@theme(dark)) { image = dark }", "}") +
      placed("pic", "override style.box");
    for (const { held, drawn } of playing(MADE + lines(declared) + text, [])) {
      expect(held).toEqual({ $type: "style", $name: "box", image: picture });
      expect(drawn).toEqual({ $type: "style", $name: "box", image: picture });
    }
  });

  test.each(pictures)("an override's block over %s reports a `nil` and replaces the picture", (_, declared) => {
    const text = FRAMED + STORED + MADE + lines(declared) + placed("pic", "define style.box") + stored("override style.box", "src = nil", COLOURED) + SCENE;
    const program = compile(text);
    expect(reportsOf(text, program)).toEqual([{ written: "nil", message: coded("nil-in-override") }]);
    const { vm } = vmBackendUnderTest.create(program.chunks!, fixedHost());
    expect(heldBox(vm.defines())["image"]).toEqual({ color: "red" });
    expect(vm.defineOf(["style", "box", "image"]).ok).toBe(false);
  });

  test("outside a style, a table made from a definition gives its own fields alone", () => {
    const look = lines("define look {", "  store art: any = 1", "}", "define look.base {", '  art = new image.framed { src = "other.png" }', "}");
    const { vm } = vmBackendUnderTest.create(compile(FRAMED + look + SCENE).chunks!, fixedHost());
    const looks = buildDefinesContext(vm.defines())["look"] as Record<string, any>;
    expect(looks["base"]["art"]).toEqual({ src: "other.png" });
  });

  test("outside a style, a picture in a style made with `new` gives its own fields alone", () => {
    const made = lines('store art = new image.framed { src = "other.png" }', "store card = new style.box { image = art }");
    const look = lines("define look {", "  store worn: any = 1", "}", "define look.base {", "  worn = card", "}");
    const text = lines("define style.box {", "  color = shade", "}") + made + look;
    const { vm } = vmBackendUnderTest.create(compile(FRAMED + STORED + text + SCENE).chunks!, fixedHost());
    const looks = buildDefinesContext(vm.defines())["look"] as Record<string, any>;
    expect(looks["base"]["worn"]).toEqual({ image: { src: "other.png" } });
  });

  const NAMED = '{ ["$type"] = "image", ["$name"] = "framed", color = shade }';

  test.each([
    ["alone", ""],
    ["over a block of every style", FADED],
    ["over a block of every style without variables", stored("override style", "opacity = 0.5")],
  ])("in play, names written by hand beside a variable stay in the style sheet, %s", (_, above) => {
    for (const { drawn } of playing(above + placed(NAMED, "define style.box"))) {
      expect(drawn).toEqual({ $type: "image", $name: "framed", color: "red" });
    }
  });

  test("in play, names written by hand beside a variable for every style stay in each style's sheet", () => {
    for (const { drawn } of playing(placed(NAMED, "override style") + lines("define style.box {", "  color = shade", "}"))) {
      expect(drawn).toEqual({ $type: "image", $name: "framed", color: "red" });
    }
  });

  test.each([
    ["stored", "opacity = strength", 0.5],
    ["literal", "opacity = 0.5", "0.5"],
  ])("in play, a style's %s block beside a value replaces names written by hand for every style", (_, row, opacity) => {
    for (const { drawn } of playing(placed(NAMED, "override style") + besideValue(stored("define style.box", row)))) {
      expect(drawn).toEqual({ opacity });
    }
  });

  const LOOK = '{ ["$type"] = "filteredimage", ["$name"] = "ui_box:shape.action", color = shade }';
  const LOOKED = { $type: "filteredimage", $name: "ui_box:shape.action", color: "red" };
  const coloured = lines("define style.box {", "  color = shade", "}");

  test.each([
    ["alone", (table: string) => placed(table, "define style.box")],
    ["over a block of every style", (table: string) => FADED + placed(table, "define style.box")],
    ["over the style's own block", (table: string) => stored("define style.box", "opacity = strength") + placed(table, "override style.box")],
    ["for every style", (table: string) => placed(table, "override style") + coloured],
  ])("in play, a look's names written by hand beside a variable stay in the style sheet, %s", (_, write) => {
    for (const { drawn } of playing(write(LOOK))) expect(drawn).toEqual(LOOKED);
    const wide = LOOK.replace(" }", ', width = "3px" }');
    for (const { drawn } of playing(write(wide))) expect(drawn).toEqual({ ...LOOKED, width: "3px" });
  });

  const scene = (line: string) => lines("scene start", `  ${line}`, "  Hello.", "end");
  const given = ['"ui_box:shape.action"', "image.ui_box:shape.action", "image.framed"];

  test.each([...given, LOOK, NAMED])("in play, what a scene writes replaces `%s` whole", (picture) => {
    const own = besideValue(placed(picture, "define style.box"));
    const everywhere = placed(picture, "override style") + coloured;
    for (const [text, field] of [[own, "style.box.image"], [everywhere, "style.image"]] as const) {
      for (const [value, image] of [
        ["{ opacity = strength }", { opacity: 0.5 }],
        ["pic", { $type: "image", $name: "framed" }],
      ] as const) {
        const [story] = playing(lines("store pic: any = image.framed") + text, ["image"], scene(`& ${field} = ${value}`));
        expect(story?.drawn).toEqual(image);
      }
    }
  });

  test.each(given)("in play, a second `define` with a stored table replaces `%s` whole", (picture) => {
    const text = lines("store faded = { opacity = 0.5 }") + placed(picture, "define style.box") + placed("faded", "define style.box");
    for (const { drawn } of playing(text, ["image"], SCENE, ["merged-redefinition"])) expect(drawn).toEqual({ opacity: 0.5 });
  });

  const FRAME = { $type: "image", $name: "framed", color: "red" };
  const byHand: [string, string, Record<string, unknown>][] = [
    ["a picture", NAMED, FRAME],
    ["a look", LOOK, LOOKED],
  ];

  test.each(byHand)("in play, %s written by hand beside a variable stays whole after a second `define`", (_, table, whole) => {
    for (const value of ["image.paper", '"none"', "{ opacity = 0.5 }", "image.ui_box:shape.dialogue"]) {
      const text = placed(table, "define style.box") + placed(value, "define style.box");
      for (const { held, drawn } of playing(text, ["image"], SCENE, ["merged-redefinition"])) {
        expect(held, value).toEqual(whole);
        expect(drawn, value).toEqual(whole);
      }
    }
  });

  test.each(byHand)("in play, a block and %s written by hand beside a variable replace each other", (_, table, whole) => {
    for (const [row, opacity] of [["opacity = strength", 0.5], ["opacity = 0.5", "0.5"]] as const) {
      const routes: [string, object][] = [
        [placed(table, "define style.box") + stored("override style.box", row), { opacity }],
        [placed(table, "override style") + stored("override style", row) + coloured, { opacity }],
        [stored("define style.box", row) + placed(table, "override style.box"), whole],
        [stored("override style", "width = strength") + placed(table, "define style.box") + stored("override style.box", row), { width: 0.5, opacity }],
      ];
      for (const [text, image] of routes) {
        for (const { drawn } of playing(text)) expect(drawn, text).toEqual(image);
      }
    }
  });

  test.each(byHand)("in play, %s written by hand for every style is whole in the styles the page is written from", (_, table, whole) => {
    const program = compile(FRAMED + STORED + placed(table, "override style") + coloured + SCENE);
    const { vm } = vmBackendUnderTest.create(program.chunks!, fixedHost());
    const shown = shownStyleOrigins(compiledStylesOf(program), declaredStylesOf(vm.defines()));
    expect(shown.authored["box"]).toEqual({ $type: "style", $name: "box", color: "red", image: whole });
  });

  test.each(byHand)("in play, a copy of %s written by hand beside a variable is whole", (_, table, whole) => {
    const own = placed(table, "define style.box");
    for (const above of ["", FADED, placed("image.ui_box:shape.dialogue", "override style"), placed('"ui_box:shape.dialogue"', "override style")]) {
      const program = compile(FRAMED + STORED + above + own + lines("define style.span {", "  image = style.box.image", "}") + SCENE);
      expect(program.diagnostics?.[uri] ?? []).toEqual([]);
      const { vm } = vmBackendUnderTest.create(program.chunks!, fixedHost());
      const drawn = mergedStyles(compiledStylesOf(program), declaredStylesOf(vm.defines()) ?? {});
      expect(drawn["span"]).toEqual({ $type: "style", $name: "span", image: whole });
    }
    for (const [above, art] of [["", "{ a = 1 }"], ["", "1"], [FADED, "{ a = 1 }"], [FADED, "1"]] as const) {
      const card = lines("define card {", `  art: any = ${art}`, "}", "define card.hero {", "  art = style.box.image", "}");
      const program = compile(FRAMED + STORED + above + own + card + SCENE);
      expect(program.diagnostics?.[uri] ?? []).toEqual([]);
      const { vm } = vmBackendUnderTest.create(program.chunks!, fixedHost());
      expect(inside(buildDefinesContext(vm.defines()), ["card", "hero", "art"]), art).toEqual(whole);
    }
  });

  test.each(byHand)("in play, %s written by hand beside a variable reads nothing of a block of every style", (_, table) => {
    const text = lines("store seen: any = 1") + FADED + placed(table, "define style.box") + scene("& seen = style.box.image.opacity");
    const program = compile(FRAMED + STORED + text);
    expect(program.diagnostics?.[uri] ?? []).toEqual([]);
    const { vm } = vmBackendUnderTest.create(program.chunks!, fixedHost());
    vm.run();
    expect(vm.global("seen")).toEqual({ ok: true, value: null });
  });

  const unnamed = (rest: string) => `{ ["$type"] = "filteredimage", ${rest} }`;
  const KIND = { $type: "filteredimage" };

  const CARDS = lines("define card {", "  x = 1", "}", "define card.crimson {", "  x = 1", "}", "define style.span {", '  color = "blue"', "}");
  const CRIMSON = { $type: "card", $name: "crimson" };
  const beside = (table: string, row: string) => table.replace(" }", `, ${row} }`);
  const withoutVariable = (table: string) => table.replace(", color = shade", "");
  const SHOWN = "@showing(action)";

  const referring: [string, (table: string) => string, object, string[]?][] = [
    ["beside a variable", (table) => placed(beside(table, "tint = card.crimson"), "define style.box"), { color: "red", tint: CRIMSON }],
    ["alone", (table) => placed(beside(withoutVariable(table), "tint = card.crimson"), "define style.box"), { tint: CRIMSON }],
    [
      "in an override",
      (table) => lines("define style.box {", '  color = "blue"', "}") + placed(beside(withoutVariable(table), "tint = card.crimson"), "override style.box"),
      { tint: CRIMSON },
    ],
    ["in a table within", (table) => placed(beside(table, "extra = { tint = card.crimson }"), "define style.box"), { color: "red", extra: { tint: CRIMSON } }],
    [
      "in a condition",
      (table) => lines("define style.box {", `  (${SHOWN}) {`, `    image = ${beside(table, "ref = style.span")}`, "  }", "}"),
      { color: "red", ref: { $type: "style", $name: "span" } },
      [SHOWN, "image"],
    ],
    ["for every style", (table) => placed(beside(table, "tint = card.crimson"), "override style") + coloured, { color: "red", tint: CRIMSON }],
    ["alone, for every style", (table) => placed(beside(withoutVariable(table), "tint = card.crimson"), "override style") + coloured, { tint: CRIMSON }],
  ];

  test.each(byHand.flatMap(([kind, table, { color: _, ...names }]) => referring.map(([place, write, fields, path]) => ({ kind, table, names, place, write, fields, path }))))(
    "in play, $kind written by hand keeps the definitions it refers to, $place",
    ({ table, names, write, fields, path }) => {
      for (const { drawn } of playing(CARDS + write(table), path)) expect(drawn).toEqual({ ...names, ...fields });
    },
  );

  test("in play, a table with a look's `$type` alone keeps the definition it refers to", () => {
    for (const { drawn } of playing(CARDS + placed(unnamed("tint = card.crimson"), "define style.box"))) expect(drawn).toEqual({ ...KIND, tint: CRIMSON });
  });

  test.each<[string, string, object]>([
    ["over a literal block", stored("define style.box", "opacity = 0.5") + placed(unnamed('color = "red"'), "override style.box"), { ...KIND, color: "red" }],
    ["over a block of every style", FADED + placed(unnamed("color = shade"), "define style.box"), { ...KIND, color: "red" }],
    [
      "with the `$type` from a variable",
      lines('store kind = "filteredimage"') + placed('{ ["$type"] = kind, color = "red" }', "define style.box"),
      { ...KIND, color: "red" },
    ],
    [
      "with the `$type` from a variable and a `$name`",
      lines('store kind = "filteredimage"') + placed('{ ["$type"] = kind, ["$name"] = "ui_box:shape.action", color = shade }', "define style.box"),
      LOOKED,
    ],
  ])("in play, a table whose `$type` is a look's is drawn as it is written, %s", (_, text, image) => {
    for (const { drawn } of playing(text)) expect(drawn).toEqual(image);
  });

  test.each([...given.slice(1), LOOK, NAMED])("in play, a table with a look's `$type` alone that a scene writes replaces `%s` whole", (picture) => {
    const green = unnamed('color = "green"');
    const own = besideValue(placed(picture, "define style.box"));
    const everywhere = placed(picture, "override style") + coloured;
    for (const [text, line] of [
      [own, `& style.box.image = ${green}`],
      [lines(`store tag = ${green}`) + own, "& style.box.image = tag"],
      [everywhere, `& style.image = ${green}`],
    ] as const) {
      const [story] = playing(text, ["image"], scene(line));
      expect(story?.drawn, line).toEqual({ ...KIND, color: "green" });
    }
  });

  const art = (head: string, value: string) => lines(`${head} {`, `  art = ${value}`, "}");
  const ofCards = (value: string) => lines("define card {", `  art: any = ${value}`, "}");

  test.each<[string, string, string, object]>([
    ["over the kind's table", ofCards("{ a = 1 }") + art("define card.hero", unnamed("b = 2")), "hero", { ...KIND, b: 2 }],
    ["with a variable", lines("store n = 2") + ofCards("{ a = 1 }") + art("define card.hero", unnamed("b = n")), "hero", { ...KIND, b: 2 }],
    [
      "in an override",
      ofCards("{ a = 1 }") + art("define card.hero", "{ a = 1 }") + art("override card.hero", unnamed("b = 2")),
      "hero",
      { ...KIND, a: 1, b: 2 },
    ],
    [
      "in a definition that inherits",
      ofCards("{ a = 1 }") + art("define card.hero", "{ a = 1 }") + art("define card.child as hero", unnamed("b = 2")),
      "child",
      { ...KIND, b: 2 },
    ],
    [
      "over a table that names a picture",
      ofCards('{ ["$type"] = "image", ["$name"] = "framed", a = 1 }') + art("define card.hero", unnamed("b = 2")),
      "hero",
      { ...KIND, b: 2 },
    ],
  ])("outside a style, a table with a look's `$type` alone keeps its own fields, %s", (_, text, name, table) => {
    const program = compile(FRAMED + text + SCENE);
    expect(program.diagnostics?.[uri] ?? []).toEqual([]);
    const { vm } = vmBackendUnderTest.create(program.chunks!, fixedHost());
    vm.run();
    const saved = vm.toSave("");
    if (!saved.ok) throw new Error("no save");
    const { vm: loaded } = vmBackendUnderTest.create(program.chunks!, fixedHost());
    expect(loaded.loadSave(saved.save).ok).toBe(true);
    for (const story of [vm, loaded]) expect(inside(buildDefinesContext(story.defines()), ["card", name, "art"])).toEqual(table);
  });

  const held = (art: string, ...rows: string[]) =>
    lines("define card {", `  art: any = ${art}`, "}", "define card.hero {", "  art {", "    color = shade", ...rows.map((row) => `    ${row}`), "  }", "}");
  const PAPER = { $type: "image", $name: "paper" };
  const WIDE = "border = strength";
  const PAINTED = '& card.hero.art.color = "blue"';

  const overFile: [string, string, object, string[], object, unknown][] = [
    [
      "under a block of the style",
      placed("card.hero.art", "define style.box") + stored("override style.box", WIDE),
      { border: 0.5 },
      ["& style.image = { opacity = strength }", "& seen = style.box.image.opacity"],
      { border: 0.5, opacity: 0.5 },
      0.5,
    ],
    [
      "beside an override of another property",
      placed("card.hero.art", "define style.box") + lines("override style.box {", "  padding = strength", "}"),
      { ...PAPER, color: "red" },
      [PAINTED, "& seen = style.box.image.color"],
      { ...PAPER, color: "blue" },
      "blue",
    ],
    [
      "for every style, under a style's block",
      placed("card.hero.art", "override style") + stored("define style.box", WIDE),
      { border: 0.5 },
      [PAINTED, "& seen = { style.image.color, style.box.image.color or 0 }"],
      { border: 0.5 },
      ["blue", 0],
    ],
    [
      "under a block of the style, over a block of every style",
      FADED + placed("card.hero.art", "define style.box") + stored("override style.box", WIDE),
      { border: 0.5, opacity: 0.5 },
      ["& seen = style.box.image.opacity"],
      { border: 0.5, opacity: 0.5 },
      0.5,
    ],
  ];

  test.each(overFile)("in play, a definition's block over the picture of a file is a value, %s", (_, text, image, rows, later, seen) => {
    const notDefined = { ok: false, failure: { kind: "notDefined" } };
    const scene = lines("scene start", "  Hello.", ...rows.map((row) => `  ${row}`), "  Bye.", "end");
    for (const { story, shown } of begun(held("image.paper") + lines("store seen: any = 1") + text, scene)) {
      expect(shown(["image"])).toEqual({ held: image, drawn: image, definition: notDefined });
      story.run();
      expect(shown(["image"])).toEqual({ held: later, drawn: later, definition: notDefined });
      expect(story.global("seen")).toEqual({ ok: true, value: seen });
    }
  });

  test.each([
    ["from a definition", "new image.framed"],
    ["from the kind", "new image"],
  ])("in play, a table made with `new` %s inside a definition's block over a picture gives its own fields alone", (_, made) => {
    const row = `tint = ${made} { src = "other.png" }`;
    const own = { color: "red", tint: { src: "other.png" } };
    for (const [art, names] of [["image.paper", PAPER], ["image.framed", { $type: "image", $name: "framed" }]] as const) {
      for (const seen of playing(held(art, row) + placed("card.hero.art", "define style.box"))) {
        expect(seen.held, art).toEqual({ ...names, ...own });
        expect(seen.drawn, art).toEqual({ ...names, ...own });
      }
    }
  });

  test("in play, in a block that a style states", () => {
    const text =
      lines("store pic = image.framed", "override style {", "  label { image = pic }", "}") +
      lines("define style.box {", "  label {", "    image { color = shade }", "  }", "}");
    const program = compile(FRAMED + STORED + text + SCENE);
    expect(program.diagnostics?.[uri] ?? []).toEqual([]);
    const { vm } = vmBackendUnderTest.create(program.chunks!, fixedHost());
    expect(heldBox(vm.defines())["label"]).toEqual({ image: { color: "red" } });
    expect(vm.defineOf(["style", "box", "label", "image"]).ok).toBe(false);
  });

  const FRAMED_REFERENCE = { $type: "image", $name: "framed" };
  const ACTING = { $type: "filteredimage", $name: "ui_box:shape.action" };
  const KEPT = lines("store pic: any = image.framed", "store acting: any = image.ui_box:shape.action");
  const inheriting = (...rows: string[]) => lines("define style.box as frame {", '  padding = "1px"', ...rows, "}");
  const offered: [string, string, unknown][] = [
    ["a name in quotes", '"paper"', "paper"],
    ["a reference", "image.paper", PAPER],
    ["a reference with options", "image.ui_box:shape.action", ACTING],
    ["a stored reference", "pic", FRAMED_REFERENCE],
    ["a stored reference with options", "acting", ACTING],
  ];
  const lineage: [string, "picture" | "block", (picture: string, row: string) => string][] = [
    ["the parent's picture", "picture", (picture) => placed(picture, "define style.frame") + inheriting()],
    ["the picture of the parent's parent", "picture", (picture) => placed(picture, "define style.wall") + lines("define style.frame as wall {", '  gap = "1px"', "}") + inheriting()],
    ["an override's picture over the parent's block", "picture", (picture, row) => stored("define style.frame", row) + inheriting() + placed(picture, "override style.box")],
    ["a picture that an override gives the parent", "picture", (picture, row) => stored("define style.frame", row) + inheriting() + placed(picture, "override style.frame")],
    ["the parent's picture over a block of every style", "picture", (picture, row) => stored("override style", row) + placed(picture, "define style.frame") + inheriting()],
    ["its own block over the parent's picture", "block", (picture, row) => placed(picture, "define style.frame") + inheriting("  image {", `    ${row}`, "  }")],
    ["an override's block over the parent's picture", "block", (picture, row) => placed(picture, "define style.frame") + inheriting() + stored("override style.box", row)],
    ["a block that an override gives the parent", "block", (picture, row) => placed(picture, "define style.frame") + inheriting() + stored("override style.frame", row)],
    ["the parent's block over the picture of every style", "block", (picture, row) => placed(picture, "override style") + stored("define style.frame", row) + inheriting()],
  ];

  test.each(offered.flatMap(([kind, picture, whole]) => lineage.map(([route, winner, write]) => ({ kind, picture, whole, route, winner, write }))))(
    "a style written `as` another shows $route: $kind",
    ({ picture, whole, winner, write }) => {
      for (const [row, opacity] of [["opacity = 0.5", "0.5"], ["opacity = strength", 0.5]] as const) {
        const text = KEPT + write(picture, row);
        const image = winner === "picture" ? whole : { opacity };
        const isStored = !/[."]/.test(picture);
        for (const { held, drawn, definition } of playing(text)) {
          expect(drawn, row).toEqual(image);
          if (isStored && row === "opacity = strength") expect(held, row).toEqual(image);
          if (winner === "block") expect(definition.ok, row).toBe(false);
        }
        if (isStored || row === "opacity = strength") continue;
        const program = compile(FRAMED + STORED + text + SCENE);
        for (const styles of [program.context?.["style"], program.styles, program.styleOrigins?.authored]) expect(styles?.["box"].image).toEqual(image);
      }
    },
  );

  const besideEvery = (own: string) => stored("override style", "opacity = 0.5") + placed("pic", "define style.frame") + own;
  const ownBlocks: [string, string][] = [
    ["its own block", besideEvery(inheriting("  image { color = shade }"))],
    ["its own picture and an override's block", besideEvery(inheriting("  image = pic") + stored("override style.box", COLOURED))],
    ["an override's block", besideEvery(inheriting() + stored("override style.box", COLOURED))],
    [
      "a block in a block",
      labelled(stored("override style", "opacity = 0.5")) + labelled(placed("pic", "define style.frame")) + inheriting("  label {", "    image { color = shade }", "  }"),
    ],
  ];

  test.each(pictures.flatMap(([kind, declared]) => ownBlocks.map(([route, text]) => ({ kind, declared, route, text }))))(
    "in play, a style written `as` one that holds $kind keeps nothing of a literal block of every style: $route",
    ({ declared, text }) => {
      for (const { drawn } of playing(MADE + lines(declared) + text, pathIn(text))) expect(drawn).toEqual({ color: "red" });
    },
  );

  test.each(byHand)("in play, a style written `as` one that holds %s written by hand beside a variable shows it whole", (_, table, whole) => {
    for (const above of ["", FADED, stored("override style", "opacity = 0.5")]) {
      const text = above + placed(table, "define style.frame") + inheriting();
      for (const { held, drawn } of playing(text)) {
        expect(held).toEqual(whole);
        expect(drawn).toEqual(whole);
      }
      const listed = (script: string) => compile(FRAMED + STORED + above + script + SCENE).styleImages?.["box"];
      expect(listed(placed(table, "define style.frame") + inheriting())).toEqual(listed(placed(table, "define style.box")));
      for (const { drawn } of playing(text + stored("override style.box", COLOURED), ["image", "color"])) expect(drawn).toBe("red");
    }
  });

  test("in play, a style written `as` another follows what a scene writes in the parent", () => {
    const scene = lines("scene start", "  Hello.", "  & style.frame.image = acting", "  Hi.", "  & style.frame.image = { opacity = strength }", "  Bye.", "end");
    for (const { story, shown } of begun(KEPT + placed("pic", "define style.frame") + inheriting(), scene)) {
      for (const image of [FRAMED_REFERENCE, ACTING, { opacity: 0.5 }]) {
        expect(shown(["image"])).toMatchObject({ held: image, drawn: image });
        story.run();
      }
    }
  });

  test("one definition's own reading replaces the picture of the kind's defaults", () => {
    const program = compile(STORED + stored("define style.box", COLOURED) + SCENE);
    const defaults = { image: { $type: "image", $name: "paper" } };
    expect(readRuntimeDefine(heldBy(program), "box", "style", defaults)?.["image"]).toEqual({ color: "red" });
  });
});
