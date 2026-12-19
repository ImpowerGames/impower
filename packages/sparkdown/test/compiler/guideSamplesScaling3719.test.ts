import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

const HERE = dirname(fileURLToPath(import.meta.url));
const DOCS = resolve(HERE, "../../docs");
const SAMPLES = resolve(DOCS, "samples");
const URI = "file:///main.sd";

const loadSampleAssets = (sampleDir: string) => {
  const assetsDir = resolve(sampleDir, "assets");
  if (!existsSync(assetsDir)) {
    return [];
  }
  return readdirSync(assetsDir).map((file) => {
    const dot = file.lastIndexOf(".");
    const name = dot >= 0 ? file.slice(0, dot) : file;
    const ext = dot >= 0 ? file.slice(dot + 1) : "";
    return {
      uri: `file:///assets/${file}`,
      type: "image",
      name,
      ext,
      data: readFileSync(resolve(assetsDir, file), "utf8"),
    };
  });
};

const compile = (script: string, assets: ReturnType<typeof loadSampleAssets> = []) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: script, version: 1, languageId: "sparkdown" },
      ...assets.map((art) => ({ ...art })),
    ],
  } as any);
  return compiler.compile({ textDocument: { uri: URI } }).program;
};

const diagnosticsOf = (program: ReturnType<typeof compile>) =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map((d: any) => `${d.range?.start?.line + 1}: ${typeof d.message === "string" ? d.message : d.message?.value}`);

const collectMarkdownFiles = (dir: string): string[] => {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectMarkdownFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      results.push(full);
    }
  }
  return results;
};

const FORBIDDEN_UNIT_RE = /\b\d+(?:\.\d+)?(?:vh|vw|cqh|cqw|rem)\b/i;

describe("guide samples 1920x1080 migration and config.ui scaling docs (#3719)", () => {
  for (const sampleName of ["bending-box", "phone-thread", "text-boxes"]) {
    test(`${sampleName}/main.sd compiles cleanly without viewport/rem units or root_text_size`, () => {
      const dir = resolve(SAMPLES, sampleName);
      const script = readFileSync(resolve(dir, "main.sd"), "utf8");
      const assets = loadSampleAssets(dir);
      expect(diagnosticsOf(compile(script, assets))).toEqual([]);
      expect(script).not.toMatch(FORBIDDEN_UNIT_RE);
      expect(script).not.toContain("root_text_size");
    });
  }

  test("guide samples and TextBoxes.md use 1920x1080 px dimensions rather than 720p dimensions", () => {
    const bendingBox = readFileSync(resolve(SAMPLES, "bending-box/main.sd"), "utf8");
    expect(bendingBox).toContain('max_width = "1080px"');
    expect(bendingBox).toContain('min_height = "240px"');
    expect(bendingBox).toContain('min_height = "min(510px, 62%)"');
    expect(bendingBox).toContain('padding = "99px 16% 48px 11%"');
    expect(bendingBox).toContain('width = "180px"');
    expect(bendingBox).toContain('height = "72px"');

    const phoneThread = readFileSync(resolve(SAMPLES, "phone-thread/main.sd"), "utf8");
    expect(phoneThread).toContain('padding_bottom = "76px"');
    expect(phoneThread).toContain('max_width = "1350px"');
    expect(phoneThread).toContain('font_size = "38px"');
    expect(phoneThread).toContain('height = "6px"');
    expect(phoneThread).toContain('translate = "-39px 0"');

    const textBoxes = readFileSync(resolve(SAMPLES, "text-boxes/main.sd"), "utf8");
    expect(textBoxes).toContain('width = "360px"');
    expect(textBoxes).toContain('height = "504px"');
    expect(textBoxes).toContain('max_width = "1080px"');
    expect(textBoxes).toContain('min_height = "180px"');
    expect(textBoxes).toContain('font_size = "42px"');
    expect(textBoxes).toContain('translate = "-225px 0"');
    expect(textBoxes).toContain('translate = "0 18px"');
    expect(textBoxes).toContain('width = "480px"');

    const textBoxesDoc = readFileSync(resolve(DOCS, "guide/TextBoxes.md"), "utf8");
    expect(textBoxesDoc).toContain('translate = "-225px 0"');
    expect(textBoxesDoc).toContain('translate = "225px 0"');
    expect(textBoxesDoc).toContain('translate = "-9px 0"');
    expect(textBoxesDoc).toContain('translate = "9px 0"');
    expect(textBoxesDoc).toContain('translate = "0 18px"');
    expect(textBoxesDoc).toContain('translate = "96px 0"');
    expect(textBoxesDoc).toContain('translate = "-96px 0"');
  });

  test("Screens.md, StyleProps.md, and DIVERGENCES.md document config.ui scaling and breakpoints", () => {
    const screens = readFileSync(resolve(DOCS, "guide/Screens.md"), "utf8");
    const scalingIdx = screens.indexOf("## 6.6 Scaling with screen size");
    expect(scalingIdx).toBeGreaterThan(-1);
    const scalingSection = screens.slice(scalingIdx);
    expect(scalingSection).toContain("scale_with_screen_size");
    expect(scalingSection).toContain("reference_resolution");
    expect(scalingSection).toContain("screen_match_mode");
    expect(scalingSection).toContain("match = 1");
    expect(scalingSection).toContain("root_text_size");
    expect(scalingSection).toContain("1920");
    expect(scalingSection).toContain("1080");

    const styleProps = readFileSync(resolve(DOCS, "guide/StyleProps.md"), "utf8");
    expect(styleProps).toContain("scale_with_screen_size");
    expect(styleProps).toContain("{ xs = 600, sm = 960, md = 1152, lg = 1536, xl = 1920 }");

    const divergences = readFileSync(resolve(DOCS, "runtime/DIVERGENCES.md"), "utf8");
    expect(divergences).toContain("reference_resolution");
    expect(divergences).toContain("root_text_size");
  });

  test("no doc under packages/sparkdown/docs/ instructs authors to set root_text_size", () => {
    for (const file of collectMarkdownFiles(DOCS)) {
      const content = readFileSync(file, "utf8");
      expect(content, file).not.toMatch(/root_text_size\s*=/);
    }
  });
});
