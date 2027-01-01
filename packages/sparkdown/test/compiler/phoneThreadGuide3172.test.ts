import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { withChapterLayouts } from "./guideExamples";
import { streamPropsOf } from "./streamPropsOf";

const HERE = dirname(fileURLToPath(import.meta.url));
const GUIDE = resolve(HERE, "../../docs/guide");
const SAMPLE_DIR = resolve(HERE, "../../docs/samples/phone-thread");
const URI = "file:///main.sd";

const SAMPLE = readFileSync(resolve(SAMPLE_DIR, "main.sd"), "utf8");
const CHAPTER = readFileSync(resolve(GUIDE, "TextBoxes.md"), "utf8");
const STYLE_PROPS = readFileSync(resolve(GUIDE, "StyleProps.md"), "utf8");
const README = readFileSync(resolve(GUIDE, "README.md"), "utf8");

const CHARACTERS = `define character.mia {
  name = "MIA"
}

define character.sam {
  name = "SAM"
}
`;

const sparkdownBlocks = (text: string): string[] => [...text.matchAll(/^```sparkdown\n([\s\S]*?)^```$/gm)].map((m) => m[1]!);

const between = (text: string, start: string, end: string): string => {
  const from = text.indexOf(start);
  expect(from, start).toBeGreaterThan(-1);
  const to = text.indexOf(end, from + start.length);
  return text.slice(from, to < 0 ? undefined : to);
};

const SECTION = between(CHAPTER, "\n## 22.13 A phone thread that stacks from the bottom", "\n## ");
const PLUS = between(STYLE_PROPS, "\n#### Styling an element by the one before it", "\n#### ");

const compile = (script: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: script, version: 1, languageId: "sparkdown" }],
  } as any);
  return compiler.compile({ textDocument: { uri: URI } }).program;
};

const diagnosticsOf = (program: ReturnType<typeof compile>) =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map((d: any) => `${d.range?.start?.line + 1}: ${typeof d.message === "string" ? d.message : d.message?.value}`);

const inChapter = (block: string) => withChapterLayouts(block, sparkdownBlocks(CHAPTER));

const withStory = (block: string) => (block.includes("scene start") ? block : `${block}\nscene start\n  MIA [receive]: Hello.\nend\n`);

const slug = (heading: string) =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, "")
    .replace(/ /g, "-");

const opacityZeroPaths = (style: unknown, path: string[] = []): string[][] => {
  if (!style || typeof style !== "object") {
    return [];
  }
  return Object.entries(style as Record<string, unknown>).flatMap(([key, value]) =>
    key === "opacity" && String(value).trim() === "0" ? [path] : opacityZeroPaths(value, [...path, key]),
  );
};

describe("the phone thread sample and its guide section (#3172)", () => {
  test("the sample project compiles with no diagnostics and sets each part the section describes", () => {
    const program = compile(SAMPLE);
    expect(diagnosticsOf(program)).toEqual([]);
    expect(streamPropsOf(program, "phone")).toEqual({ advance: "auto", pause: "0.4s", replace: "run", swap: "wait", stack: "bottom" });
    expect(program.context?.["typewriter"]?.["receive"]?.["letter_pause"]).toBe(0);
    const style = program.context?.["style"] ?? {};
    const part = (name: string) => style["phone"]?.[`>> ${name}`];
    expect(part("incoming")).toMatchObject({
      "@show": { "> dots": { display: "flex", animation: "typing" }, "> text": { opacity: "0" } },
      "+ incoming": { "margin_top": "-0.2em" },
    });
    expect(part("draft")).toMatchObject({ "@initial": { opacity: "0" }, "@hide": { opacity: "0" } });
    expect(part("outgoing")?.["@initial"]).toBeUndefined();
    expect(part("handset")).toMatchObject({ width: "95%" });
    expect(part("handset")?.["height"]).toBeUndefined();
    expect(String(part("handset")?.["transition_property"])).toContain("layout");
    expect(program.context?.["animation"]?.["typing"]?.["timing"]).toMatchObject({ duration: 0.5, iterations: 2 });
    expect(SAMPLE).toContain("template.bubble.outgoing #kind=dialogue #variant=send #add=after #from=draft { text }");
    expect(SAMPLE).toContain("content.draft #kind=dialogue #variant=send #clear {");
  });

  test("no style in the sample hides an entry by its position or its opacity", () => {
    const style = compile(SAMPLE).context?.["style"] ?? {};
    for (const name of ["bubble", "incoming", "outgoing"]) {
      const part = style["phone"]?.[`>> ${name}`];
      expect(part, name).toBeDefined();
      for (const path of opacityZeroPaths(part)) {
        const allowed = path[0] === "@initial" || path[0] === "@hide" || (path[0] === "@show" && path[1] === "> text");
        expect(allowed, `${name}: ${path.join(" ")}`).toBe(true);
      }
      expect(part?.["position"] ?? "relative", name).toBe("relative");
      expect(part?.["visibility"], name).toBeUndefined();
    }
  });

  test("the story writes a page that ends on a received message and a last reply with a second wait", () => {
    const story = SAMPLE.slice(SAMPLE.indexOf("scene start"));
    expect(story).toMatch(/^\s+SAM \[send\]: .+ > >$/m);
    expect(story).toMatch(/^\s+MIA \[receive\]: meet me outside\n\s+Sam looks up at the window\.$/m);
    expect(story).toMatch(/^\s+SAM \[send\]: .{40,} >$/m);
  });

  test("every example in the section compiles with no diagnostics", () => {
    const blocks = sparkdownBlocks(SECTION);
    expect(blocks).toHaveLength(9);
    for (const block of blocks) {
      expect(diagnosticsOf(compile(`${CHARACTERS}\n${withStory(inChapter(block))}`)), block).toEqual([]);
    }
  });

  test("the section's examples together give every style of the sample except the header's", () => {
    const blocks = sparkdownBlocks(SECTION);
    const section = compile(`${CHARACTERS}\n${blocks.join("\n")}`);
    expect(diagnosticsOf(section)).toEqual([]);
    const sample = compile(SAMPLE);
    const header = new Set(["contact", "contact_name", "spade", "header_rule"].map((name) => `>> ${name}`));
    const phone = Object.fromEntries(Object.entries(sample.context?.["style"]?.["phone"] ?? {}).filter(([key]) => !header.has(key)));
    expect(Object.keys(phone)).toEqual(expect.arrayContaining(["handset", "thread", "bubble", "incoming", "dots", "outgoing", "compose", "draft", "rule", "continuemark"].map((name) => `>> ${name}`)));
    expect(section.context?.["style"]?.["phone"]).toEqual(phone);
    expect(section.context?.["animation"]?.["typing"]).toEqual(sample.context?.["animation"]?.["typing"]);
    expect(streamPropsOf(section, "phone")).toEqual(streamPropsOf(sample, "phone"));
    expect(SECTION).toContain("The header, `contact` with its `contact_name`, `spade` and `header_rule`, is plain styling");
  });

  test("every line of the section's examples is the sample's own text", () => {
    const sampleLines = new Set(["override style.phone {", ...SAMPLE.split("\n").map((line) => line.trim())]);
    for (const block of sparkdownBlocks(SECTION)) {
      for (const line of block.split("\n").map((l) => l.trim()).filter(Boolean)) {
        expect(sampleLines.has(line), `${line}\n--- in ---\n${block}`).toBe(true);
      }
    }
  });

  test("the README names the sample, and every link in the section reaches a heading that exists", () => {
    expect(README).toContain("`packages/sparkdown/docs/samples/phone-thread`");
    expect(SECTION).toContain("`packages/sparkdown/docs/samples/phone-thread`");
    const links = [...SECTION.matchAll(/\]\((\.\/[^)#]+\.md)?(?:#([^)]+))?\)/g)];
    expect(links.length).toBeGreaterThan(12);
    for (const [, file, anchor] of links) {
      const target = file ? resolve(GUIDE, file) : resolve(GUIDE, "TextBoxes.md");
      expect(existsSync(target), file).toBe(true);
      if (anchor) {
        const headings = [...readFileSync(target, "utf8").matchAll(/^#{1,6} (.+)$/gm)].map((m) => slug(m[1]!));
        expect(headings, `${file ?? ""}#${anchor}`).toContain(anchor);
      }
    }
  });

  test("the style guide documents `+` with the grouped bubbles as its example, and the example compiles", () => {
    const nested = between(STYLE_PROPS, "\n### Nested selectors, breakpoints & states", "\n#### ");
    expect(nested).toContain("- `(+ selector) { … }` targets an element that comes straight after the styled element");
    expect(nested).toContain("](#styling-an-element-by-the-one-before-it)");
    const [example] = sparkdownBlocks(PLUS);
    expect(example).toContain('(+ incoming) { margin_top = "-0.2em" }');
    const program = compile(`${CHARACTERS}\n${withStory(example!)}`);
    expect(diagnosticsOf(program)).toEqual([]);
    expect(program.context?.["style"]?.["phone"]?.[">> incoming"]).toMatchObject({ "+ incoming": { "margin_top": "-0.2em" } });
    expect(PLUS).toContain("](./TextBoxes.md#2213-a-phone-thread-that-stacks-from-the-bottom)");
    expect(CHAPTER).toMatch(/^## 22\.13 A phone thread that stacks from the bottom$/m);
  });
});
