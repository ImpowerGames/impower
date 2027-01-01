import { describe, expect, test } from "vitest";
import { MAIN_URI, programCompiler } from "../program/programHarness";
import { coded, reportText } from "../reportText";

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

  test("a value read from a variable changes nothing either", () => {
    const text = 'store tint = "red"\noverride style.layouts {\n  color = tint\n}\n';
    const program = compile(text);
    expect(plain(program.context.style.layouts)).toEqual(plain(styleOf("", "layouts")));
    expect(program.styleOrigins.authored.layouts).toBeUndefined();
    expect(program.styleOrigins.builtin.layouts).toEqual(compile("").styleOrigins.builtin.layouts);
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
