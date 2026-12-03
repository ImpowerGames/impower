import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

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

const CHARACTERS = `define mia as character with
  name = "MIA"
end

define sam as character with
  name = "SAM"
end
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
  "22.11 The editor preview, stepping back, skipping and reduced motion",
  "22.12 How the sample differs from the prototype",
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
    const blocks = sparkdownBlocks(CHAPTER);
    expect(blocks).toHaveLength(18);
    const alone = blocks.filter((block) => !block.startsWith("stream phone {"));
    expect(alone).toHaveLength(17);
    for (const block of alone) {
      expect(diagnosticsOf(compile(`${CHARACTERS}\n${withStory(block)}`)), block).toEqual([]);
    }
  });

  test("the exchange and thread stories compile with the layouts their sections build", () => {
    const [exchangeLayout, , , exchangeStory] = sparkdownBlocks(section("22.8 An exchange, step by step"));
    expect(diagnosticsOf(compile(`${CHARACTERS}\n${exchangeLayout}\n${exchangeStory}`))).toEqual([]);
    const [threadLayout, dots, bubble, threadStory] = sparkdownBlocks(section("22.9 A message thread, step by step"));
    const [streamBlock] = sparkdownBlocks(section("22.7 Streams"));
    expect(diagnosticsOf(compile(`${CHARACTERS}\n${threadLayout}\n${streamBlock}\n${dots}\n${bubble}\n${threadStory}`))).toEqual([]);
  });

  test("the worked layouts, streams and stories are the sample's own text", () => {
    const sampleLines = new Set(SAMPLE_SCRIPT.split("\n").map((line) => line.trim()));
    for (const block of sparkdownBlocks(CHAPTER)) {
      if (/^style /.test(block)) {
        continue;
      }
      for (const line of block.split("\n").map((l) => l.trim()).filter((l) => l && l !== "scene start" && l !== "end")) {
        expect(sampleLines.has(line), `${line}\n--- in ---\n${block}`).toBe(true);
      }
    }
  });

  test("the sample's story plays each behaviour the chapter describes", () => {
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
