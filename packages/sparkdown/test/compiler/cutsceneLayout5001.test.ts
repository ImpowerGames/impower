import { describe, expect, test } from "vitest";
import { compiledStylesOf, declaredStylesOf, mergedStyles } from "../../src/compiler/context";
import { fixedHost } from "../engineUnderTest";
import { MAIN_URI, programCompiler } from "../program/programHarness";
import { coded, reportText } from "../reportText";
import { vmBackendUnderTest } from "../vmUnderTest";

const START = "\nscene start\n  Hello.\nend\n";

const compile = (text: string): any => programCompiler({ [MAIN_URI]: text + START }).compile().program;

const reports = (text: string): string[] => {
  const lines = (text + START).split("\n");
  return Object.values<any[]>(compile(text).diagnostics ?? {})
    .flat()
    .map(({ range: { start, end }, severity, code, data, message }) => {
      const word = lines[start.line]!.slice(start.character, start.line === end.line ? end.character : undefined);
      return `${start.line + 1} ${severity === 1 ? "error" : "warning"} ${word}: ${reportText({ code, message, data })}`;
    });
};

const tags = (nodes: any[] | undefined): string[] => (nodes ?? []).flatMap((node) => [node.tag ?? node.kind, ...tags(node?.children)]);

const layoutTags = (text: string): string[] => tags(compile(text).sparkle.layouts.cutscene?.children);

const styleOf = (text: string, name: string) => compile(text).context.style[name];

const plain = (style: Record<string, unknown>) => Object.fromEntries(Object.entries(style).filter(([key]) => !key.startsWith("$")));

const script = (...rows: string[]) => [...rows, ""].join("\n");

const FRAMED = script("define image.framed {", '  src = "framed.png"', "}", "define image.other {", '  src = "other.png"', "}");
const STORED = script("store pic: any = image.framed", "store second: any = image.other");

const drawnInPlay = (text: string, write: string) => {
  const program = programCompiler({ [MAIN_URI]: text + script("", "scene start", "  Hello.", `  & ${write}`, "  Bye.", "end") }).compile().program;
  const { vm } = vmBackendUnderTest.create(program.chunks!, fixedHost());
  const drawn = () => mergedStyles(compiledStylesOf(program), declaredStylesOf(vm.defines()) ?? {}) as Record<string, Record<string, unknown>>;
  vm.run();
  const before = drawn();
  vm.run();
  return { before, after: drawn() };
};

describe("the built-in `layout cutscene` (I-5001)", () => {
  test("holds one image and has the look of a video over everything", () => {
    expect(layoutTags("")).toEqual(["image"]);
    expect(styleOf("", "cutscene")).toMatchObject({ z_index: "2000", background_color: "black", pointer_events: "auto" });
    expect(JSON.stringify(styleOf("", "layouts"))).not.toContain("cutscene");
  });

  test("an author restyles it", () => {
    const text = 'override style.cutscene {\n  background_color = "white"\n  (> image) {\n    object_fit = "cover"\n  }\n}\n';
    expect(reports(text)).toEqual([]);
    expect(styleOf(text, "cutscene")).toMatchObject({ z_index: "2000", background_color: "white" });
  });

  const reference = (name: string) => ({ $type: "image", $name: name });

  test.each([
    ["a reference", "", "image.framed", reference("framed")],
    ["a name in quotes", "", '"framed"', "framed"],
    ["a reference in a variable", STORED, "pic", reference("framed")],
  ])("in play, an author's picture stands beside the built-in look: %s", (_what, stores, picture, whole) => {
    const look = script("override style.cutscene {", '  background_color = "white"', `  background_image = ${picture}`, "  (> emblem) {", `    image = ${picture}`, "  }", "}");
    const text = FRAMED + stores + script("replace layout cutscene {", "  image", "  emblem { image }", "}") + look;
    expect(reports(text)).toEqual([]);
    const { before, after } = drawnInPlay(text, stores ? "style.cutscene.background_image = second" : "local n = 1");
    const shown = { ...plain(styleOf("", "cutscene")), background_color: "white", background_image: whole, "> emblem": { image: whole } };
    expect(plain(before["cutscene"]!)).toEqual(shown);
    expect(plain(after["cutscene"]!)).toEqual(stores ? { ...shown, background_image: reference("other") } : shown);
  });

  test("an author rearranges it", () => {
    const text = 'replace layout cutscene {\n  image\n  hint { text "Click to skip" }\n}\n';
    expect(reports(text)).toEqual([]);
    expect(layoutTags(text)).toEqual(["image", "hint", "text"]);
  });

  test("its name is taken", () => {
    expect(reports("layout cutscene {\n  image\n}\n")).toHaveLength(1);
  });
});

describe("a `layout cutscene` without an `image` (I-5001)", () => {
  const missing = (line: number, word: string) => `${line} warning ${word}: ${coded("cutscene-without-image")}`;

  test.each([
    ["written with only a text", 'replace layout cutscene {\n  hint { text "Click to skip" }\n}\n', [missing(1, "cutscene")]],
    ["written empty", "replace layout cutscene {\n}\n", [missing(1, "cutscene")]],
    ["with only a component that has none", 'component clip {\n  text "Hi"\n}\n\nreplace layout cutscene {\n  clip\n}\n', [missing(5, "cutscene")]],
    ["with an image only in a template of a cast", "replace layout cutscene {\n  cast {\n    template.slot {\n      image\n    }\n  }\n}\n", [missing(1, "cutscene")]],
    ["with an image only in a template of a stream", "replace layout cutscene {\n  stream {\n    template #kind=dialogue {\n      image\n    }\n  }\n}\n", [missing(1, "cutscene")]],
    ["with an image in an element", "replace layout cutscene {\n  frame {\n    image\n  }\n}\n", []],
    ["with an image in a component", "component clip {\n  image\n}\n\nreplace layout cutscene {\n  clip\n}\n", []],
    ["with an image in one branch", "store wide = true\nreplace layout cutscene {\n  if wide then\n    image\n  end\n}\n", []],
  ])("%s", (_what, text, expected) => {
    expect(reports(text)).toEqual(expected);
  });
});

describe("`cutscene` opens by itself (I-5001)", () => {
  const MENU = (slot: string) => `layout menu {\n  ${slot}\n}\n`;

  test("a slot cannot list it, as it cannot list `loading`", () => {
    const named = (name: string) => reports(MENU(`slot { ${name} }`)).map((report) => report.replaceAll(name, "NAME"));
    expect(named("cutscene")).toHaveLength(1);
    expect(named("cutscene")).toEqual(named("loading"));
  });

  test("it holds no slot, as `loading` holds none", () => {
    const held = (name: string) =>
      reports(`layout home {\n  text "Home"\n}\n\nreplace layout ${name} {\n  image\n  slot { home }\n}\n`).map((report) => report.replaceAll(name, "NAME"));
    expect(held("cutscene")).toHaveLength(1);
    expect(held("cutscene")).toEqual(held("loading"));
  });
});

describe("`style.layouts` belongs to the built-in definitions (I-5001)", () => {
  const LOOK = '{\n  color = "red"\n  (>> bold) {\n    color = "blue"\n  }\n}\n';

  test.each(["define", "override", "replace"])("`%s style.layouts` gets one warning and changes nothing", (header) => {
    const text = `${header} style.layouts ${LOOK}`;
    expect(reports(text)).toEqual([`1 warning layouts: ${coded("part-style-of-root", { name: "layouts" })}`]);
    expect(plain(styleOf(text, "layouts"))).toEqual(plain(styleOf("", "layouts")));
  });

  test.each([
    ["layout", "define"],
    ["layout", "override"],
    ["component", "define"],
  ])("a `%s layouts` in the script does not give `%s style.layouts` anything to style", (kind, header) => {
    const text = `${kind} layouts {\n  text "Hello"\n}\n${header} style.layouts ${LOOK}`;
    expect(reports(text)).toEqual([`4 warning layouts: ${coded("part-style-of-root", { name: "layouts" })}`]);
  });

  test("without the built-in definitions, it is a name like any other, and a second `define` is an error", () => {
    const codes = (name: string) => {
      const compiler = programCompiler({ [MAIN_URI]: `define style.${name} ${LOOK}`.repeat(2) + START }, { useBuiltinsPrelude: false });
      const reported = Object.values<any[]>((compiler.compile().program as any).diagnostics ?? {}).flat();
      return reported.map(({ code }) => String(code));
    };
    expect(codes("layouts")).toContain("redefinition");
    expect(codes("layouts")).toEqual(codes("hud"));
  });

  test("a value read from a variable changes nothing either", () => {
    const text = 'store tint = "red"\noverride style.layouts {\n  color = tint\n}\n';
    const program = compile(text);
    expect(plain(program.context.style.layouts)).toEqual(plain(styleOf("", "layouts")));
    expect(program.styleOrigins.authored.layouts).toBeUndefined();
    expect(program.styleOrigins.builtin.layouts).toEqual(compile("").styleOrigins.builtin.layouts);
  });

  test.each(["override", "replace"])("in play, a picture that `%s style.layouts` reads from a variable reaches no style", (header) => {
    const child = script("replace layout main {", "  box { image }", "}", "define style.box {", '  padding = "1px"', "}");
    const plays = (layouts: string) => drawnInPlay(FRAMED + STORED + layouts + child, "pic = second");
    expect(plays(script(`${header} style.layouts {`, "  background_image = pic", "}"))).toEqual(plays(""));
  });

  test("a picture it names is not followed, whether written or read from a variable", () => {
    const hero = 'define image.hero {\n  src = "hero.png"\n}\nstore pic = "hero"\n';
    const imagesOf = (text: string) => compile(hero + text).styleImages;
    expect(imagesOf("override style.main {\n  image = pic\n}\n")).toBeDefined();
    for (const value of ["pic", '"hero"']) {
      expect(imagesOf(`override style.layouts {\n  (> main) {\n    image = ${value}\n  }\n}\n`)).toBeUndefined();
    }
  });
});

describe("`override style { … }` reaches the built-in styles of the root and of the cutscene (I-5001)", () => {
  test.each([
    ["no `style.layouts`", ""],
    ["an `override style.layouts`", 'override style.layouts { border = "1px", color = "red" }'],
    ["an `override style.layouts` that reads a variable", "override style.layouts { border = tint, color = tint }"],
    ["a `replace style.layouts`", 'replace style.layouts { border = "1px" }'],
  ])("beneath their own values, beside %s", (_beside, root) => {
    const text = script('store tint = "red"', 'override style { border = "7px", z_index = "5" }', root);
    for (const [name, own] of [["layouts", "5"], ["cutscene", "2000"], ["loading", "1000"]] as const) {
      expect(plain(styleOf(text, name)), name).toEqual({ ...plain(styleOf("", name)), border: "7px", z_index: own });
    }
  });
});
