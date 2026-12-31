import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { withChapterLayouts } from "./guideExamples";
import { streamPropsOf } from "./streamPropsOf";

const HERE = dirname(fileURLToPath(import.meta.url));
const GUIDE = resolve(HERE, "../../docs/guide");
const SAMPLE = resolve(HERE, "../../docs/samples/text-boxes");
const URI = "file:///main.sd";

const ART = readdirSync(resolve(SAMPLE, "assets")).map((file) => {
  const name = file.slice(0, file.lastIndexOf("."));
  const ext = file.slice(file.lastIndexOf(".") + 1);
  return { uri: `file:///assets/${file}`, type: "image", name, ext, data: readFileSync(resolve(SAMPLE, "assets", file), "utf8") };
});

const SAMPLE_SCRIPT = readFileSync(resolve(SAMPLE, "main.sd"), "utf8");
const CHAPTER = readFileSync(resolve(GUIDE, "TextBoxes.md"), "utf8");
const README = readFileSync(resolve(GUIDE, "README.md"), "utf8");
const TEXT_BOXES = CHAPTER.slice(0, CHAPTER.indexOf("\n## 22.13 "));

const CHARACTERS = `define character.mia {
  name = "MIA"
}

define character.sam {
  name = "SAM"
}
`;

const sparkdownBlocks = (text: string): string[] => [...text.matchAll(/^```sparkdown\n([\s\S]*?)^```$/gm)].map((m) => m[1]!);

const section = (heading: string): string => {
  const start = CHAPTER.indexOf(`\n## ${heading}`);
  expect(start, heading).toBeGreaterThan(-1);
  const end = CHAPTER.indexOf("\n## ", start + 1);
  return CHAPTER.slice(start, end < 0 ? undefined : end);
};

const compile = (script: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: script, version: 1, languageId: "sparkdown" }, ...ART.map((art) => ({ ...art }))],
  } as any);
  return compiler.compile({ textDocument: { uri: URI } }).program;
};

const diagnosticsOf = (program: ReturnType<typeof compile>) =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map((d: any) => `${d.range?.start?.line + 1}: ${typeof d.message === "string" ? d.message : d.message?.value}`);

const inChapter = (block: string) => withChapterLayouts(block, sparkdownBlocks(CHAPTER));

const withStory = (block: string) => (block.includes("scene start") ? block : `${block}\nscene start\n  MIA: Hello.\nend\n`);

const slug = (heading: string) =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, "")
    .replace(/ /g, "-");

const SECTIONS = [
  "22.1 When an element is on screen",
  "22.2 How an element appears and leaves",
  "22.3 Reacting to what is showing",
  "22.4 Changes of place and size",
  "22.5 A layout for each kind of text",
  "22.6 Variants and speakers",
  "22.7 Streams",
  "22.8 An exchange, step by step",
  "22.9 A message thread, step by step",
  "22.10 Casts",
  "22.11 The editor preview, stepping back and skipping",
  "22.12 How the sample differs from the prototype",
  "22.13 A phone thread that stacks from the bottom",
];

describe("the text boxes chapter and its sample project (#2749)", () => {
  test("the chapter is listed in the guide's README and holds its sections in order", () => {
    expect(README).toContain("](./TextBoxes.md)");
    const headings = [...CHAPTER.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    expect(headings).toEqual(SECTIONS);
  });

  test("the sample project compiles with no diagnostics", () => {
    const program = compile(SAMPLE_SCRIPT);
    expect(diagnosticsOf(program)).toEqual([]);
    expect(program.context?.["typewriter"]?.["receive"]?.["letter_pause"]).toBe(0);
    expect(program.context?.["typewriter"]?.["earlier"]?.["letter_pause"]).toBe(0);
  });

  test("every example in the chapter compiles with no diagnostics against the sample's art", () => {
    const blocks = sparkdownBlocks(TEXT_BOXES);
    expect(blocks).toHaveLength(19);
    for (const block of blocks) {
      expect(diagnosticsOf(compile(`${CHARACTERS}\n${withStory(inChapter(block))}`)), block).toEqual([]);
    }
  });

  test("the exchange and thread stories compile with the layouts their sections build", () => {
    const [exchangeLayout, lineStyle, frameAndNames, exchangeStory] = sparkdownBlocks(section("22.8 An exchange, step by step"));
    const exchange = compile(`${CHARACTERS}\n${exchangeLayout}\n${lineStyle}\n${frameAndNames}\n${exchangeStory}`);
    expect(diagnosticsOf(exchange)).toEqual([]);
    expect(exchange.context?.["style"]?.["exchange"]?.[">> names"]).toMatchObject({ display: "flex", "flex_direction": "row", "justify_content": "space-between" });
    const [threadLayout, dots, bubble, typewriters, threadStory] = sparkdownBlocks(section("22.9 A message thread, step by step"));
    const [streamExample] = sparkdownBlocks(section("22.7 Streams"));
    const [receive] = sparkdownBlocks(section("22.6 Variants and speakers"));
    const thread = compile(`${CHARACTERS}\n${receive}\n${threadLayout}\n${dots}\n${bubble}\n${typewriters}\n${threadStory}`);
    expect(diagnosticsOf(thread)).toEqual([]);
    expect(streamPropsOf(thread, "phone")).toEqual(streamPropsOf(compile(withStory(streamExample!)), "phone"));
    expect(streamPropsOf(exchange, "exchange")).toEqual({ advance: "auto" });
    expect(thread.context?.["typewriter"]?.["receive"]?.["letter_pause"]).toBe(0);
    expect(thread.context?.["typewriter"]?.["earlier"]?.["letter_pause"]).toBe(0);
  });

  test("the frame copied from 22.2, 22.3, 22.4 and 22.8 in order keeps every transition it needs", () => {
    const first = (heading: string) => sparkdownBlocks(section(heading))[0]!;
    const [, , frameAndNames] = sparkdownBlocks(section("22.8 An exchange, step by step"));
    const copied = [first("22.2 How an element appears and leaves"), first("22.3 Reacting to what is showing"), first("22.4 Changes of place and size"), frameAndNames].join("\n");
    const program = compile(withStory(copied));
    expect(
      Object.values(program.diagnostics ?? {})
        .flat()
        .map(({ code }) => String(code))
        .filter((code) => /redefin/.test(code)),
    ).toEqual(["merged-redefinition", "merged-redefinition", "merged-redefinition"]);
    const frame = program.context?.["style"]?.["textbox"]?.[">> frame"];
    const properties = String(frame?.["transition_property"]).split(",").map((property) => property.trim());
    expect(properties).toEqual(["opacity", "background-color", "translate", "layout"]);
    expect(frame?.["@show"]?.["transition_duration"]).toBe("0.28s, 0.08s, 0.2s, 0.2s");
  });

  test("the worked layouts, streams and stories are the sample's own text", () => {
    const sampleLines = new Set(SAMPLE_SCRIPT.split("\n").map((line) => line.trim()));
    for (const block of sparkdownBlocks(TEXT_BOXES)) {
      if (/^define style[.]|^override style[.](?:textbox|exchange|stage|phone) /.test(block)) {
        continue;
      }
      for (const line of block.split("\n").map((l) => l.trim()).filter((l) => l && l !== "scene start" && l !== "end")) {
        expect(sampleLines.has(line), `${line}\n--- in ---\n${block}`).toBe(true);
      }
    }
  });

  test("the sample's styles give each behaviour its arrival, departure and settled looks", () => {
    const program = compile(SAMPLE_SCRIPT);
    const style = program.context?.["style"] ?? {};
    expect(style["heading"]).toMatchObject({ "@initial": { opacity: "0" }, "@hide": { opacity: "0", "transition_duration": "0s" } });
    const part = (owner: string, name: string) => style[owner]?.[`>> ${name}`];
    expect(part("textbox", "frame")).toMatchObject({ "@initial": { opacity: "0" }, "@hide": { opacity: "0" } });
    expect(style["textbox"]).toMatchObject({
      "@showing(action)": { ">> frame": { "background_color": "#222222" } },
      "@showing(exchange)": { ">> frame": { width: "92%" } },
      "@variant(left)": { ">> frame": { translate: "-9px 0" } },
      "@variant(right)": { ">> frame": { translate: "9px 0" } },
    });
    expect(String(part("textbox", "frame")?.["transition_property"])).toContain("layout");
    expect(part("phone", "dots")).toMatchObject({ display: "none" });
    expect(part("phone", "typing")).toMatchObject({ "@show": { "> dots": { display: "block" }, "> text": { display: "none" } } });
    expect(part("exchange", "names")).toMatchObject({ "flex_direction": "row" });
    expect(part("exchange", "line")).toMatchObject({
      "@latest": { opacity: "1", scale: "1" },
      "#variant=left": { "@initial": { translate: "-225px 0" } },
      "#variant=right": { "@initial": { translate: "225px 0" } },
    });
    expect(part("phone", "bubble")).toMatchObject({ "@initial": { opacity: "0" }, "@hide": { opacity: "0" }, "#variant=earlier": { "@initial": { opacity: "1" } } });
    expect(part("stage", "actor")).toMatchObject({
      "@initial": { translate: "96px 0" },
      "#variant=left": { left: "26%", "@initial": { translate: "-96px 0" } },
      "#variant=right": { left: "74%" },
      "@latest": { "> portrait": { filter: "none" } },
    });
    expect(style["stage"]?.[">> portrait"]).toMatchObject({ "@initial": { opacity: "0" }, "@hide": { opacity: "0" } });
    expect(streamPropsOf(program, "phone")).toEqual({ advance: "auto", pause: "0.6s", replace: "run", carry: 1 });
    expect(streamPropsOf(program, "exchange")).toEqual({ advance: "auto" });
  });

  test("the sample's story writes the cues each behaviour needs", () => {
    const story = SAMPLE_SCRIPT.slice(SAMPLE_SCRIPT.indexOf("scene start"));
    expect(story).toMatch(/^\s+\$: /m);
    expect(story).toMatch(/^\s+MIA \[left\]: /m);
    expect(story).toMatch(/^\s+SAM \[right\]: /m);
    expect(story).toMatch(/^\s+MIA \[earlier\]: .* >>$/m);
    expect(story).toMatch(/^\s+SAM \[send\]: .* >$/m);
    expect(story).toMatch(/^\s+SAM \[send\]: .*-- >>$/m);
    expect(story).toContain("[[mia@happy using fade]]");
  });

  test("every link in the chapter reaches a heading that exists", () => {
    const links = [...CHAPTER.matchAll(/\]\((\.\/[^)#]+\.md)?(?:#([^)]+))?\)/g)];
    expect(links.length).toBeGreaterThan(20);
    for (const [, file, anchor] of links) {
      const target = file ? resolve(GUIDE, file) : resolve(GUIDE, "TextBoxes.md");
      expect(existsSync(target), file).toBe(true);
      if (anchor) {
        const headings = [...readFileSync(target, "utf8").matchAll(/^#{1,6} (.+)$/gm)].map((m) => slug(m[1]!));
        expect(headings, `${file ?? ""}#${anchor}`).toContain(anchor);
      }
    }
  });
});
