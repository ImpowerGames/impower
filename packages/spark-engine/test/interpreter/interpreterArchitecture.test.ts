import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../../../..");
const DOC_PATH = join(REPO_ROOT, "docs/engine/interpreter-architecture.md");
const ESLINT_CONFIG_PATH = join(REPO_ROOT, "eslint.config.js");
const FACADE_REL =
  "packages/spark-engine/src/game/modules/interpreter/classes/InterpreterModule.ts";

const EXPECTED_COLLABORATORS = [
  {
    name: "InterpreterContextView",
    path: "packages/spark-engine/src/game/modules/interpreter/context/InterpreterContextView.ts",
  },
  {
    name: "BeatQueueStore",
    path: "packages/spark-engine/src/game/modules/interpreter/queue/BeatQueueStore.ts",
  },
  {
    name: "StoryLineParser",
    path: "packages/spark-engine/src/game/modules/interpreter/parse/StoryLineParser.ts",
  },
  {
    name: "BeatTimelineCompiler",
    path: "packages/spark-engine/src/game/modules/interpreter/timeline/BeatTimelineCompiler.ts",
  },
  {
    name: "InterpreterModule",
    path: FACADE_REL,
  },
] as const;

const nonBlankLineCount = (text: string): number =>
  text.split(/\r?\n/).filter((line) => line.trim().length > 0).length;

const importedSpecifiers = (text: string): string[] =>
  ts.preProcessFile(text, true, true).importedFiles.map((entry) => entry.fileName);

describe("InterpreterModule architecture and doc drift guard", () => {
  it("keeps InterpreterModule.ts as a thin coordinator facade free of direct display, directive, cue and AssetModule parse coupling", () => {
    const facadePath = join(REPO_ROOT, FACADE_REL);
    const source = readFileSync(facadePath, "utf8");
    expect(nonBlankLineCount(source)).toBeLessThanOrEqual(300);

    const imports = importedSpecifiers(source);
    expect(
      imports.filter(
        (spec) =>
          spec.includes("sparkdown/src/display") ||
          /(^|\/)(readDirective|readCue)(\.[cm]?[jt]s)?$/.test(spec) ||
          spec.includes("sparkdown/src/program") ||
          spec.includes("sparkdown/src/ts-vm"),
      ),
    ).toEqual([]);
    expect(imports).toEqual(
      expect.arrayContaining([
        "../context/InterpreterContextView",
        "../queue/BeatQueueStore",
        "../parse/StoryLineParser",
        "../timeline/BeatTimelineCompiler",
      ]),
    );
  });

  it("isolates all four pure collaborators under 900 non-blank lines with zero upward engine or AssetModule imports", () => {
    for (const collaborator of EXPECTED_COLLABORATORS.filter(
      (entry) => entry.name !== "InterpreterModule",
    )) {
      const fullPath = join(REPO_ROOT, collaborator.path);
      expect(existsSync(fullPath), collaborator.path).toBe(true);
      const source = readFileSync(fullPath, "utf8");
      expect(nonBlankLineCount(source)).toBeLessThanOrEqual(900);
      const imports = importedSpecifiers(source);
      expect(
        imports.filter(
          (spec) =>
            /(^|\/)(InterpreterModule|Game|Module|Connection|AssetModule|AudioModule|UIModule|WorldModule|CoreModule|SynthBuffer|ToneSampleCache)(\.[cm]?[jt]s)?$/.test(
              spec,
            ) ||
            spec.includes("core/classes/messages") ||
            spec.includes("sparkdown/src/program") ||
            spec.includes("sparkdown/src/ts-vm"),
        ),
        collaborator.path,
      ).toEqual([]);
    }

    const parserSource = readFileSync(
      join(
        REPO_ROOT,
        "packages/spark-engine/src/game/modules/interpreter/parse/StoryLineParser.ts",
      ),
      "utf8",
    );
    expect(parserSource).not.toMatch(/\b_game\b|assets\?\s*\.\s*notice/);

    const compilerSource = readFileSync(
      join(
        REPO_ROOT,
        "packages/spark-engine/src/game/modules/interpreter/timeline/BeatTimelineCompiler.ts",
      ),
      "utf8",
    );
    expect(
      importedSpecifiers(compilerSource).filter((spec) =>
        /(^|\/)(StoryLineParser|BeatQueueStore)(\.[cm]?[jt]s)?$/.test(spec),
      ),
    ).toEqual([]);
  });

  it("keeps docs/engine/interpreter-architecture.md aligned with the source tree and eslint.config.js boundaries", () => {
    expect(existsSync(DOC_PATH)).toBe(true);
    const doc = readFileSync(DOC_PATH, "utf8");
    expect(doc).toContain("I-3474");
    expect(doc).toContain("I-3473");
    expect(doc).not.toMatch(/(^|\s)#347[34]\b/);

    for (const collaborator of EXPECTED_COLLABORATORS) {
      expect(doc).toContain(collaborator.name);
      expect(doc).toContain(collaborator.path);
    }

    const docInterpreterPaths = [
      ...new Set(
        doc.match(
          /packages\/spark-engine\/src\/game\/modules\/interpreter\/[A-Za-z0-9_./-]+\.ts/g,
        ) ?? [],
      ),
    ];
    expect(docInterpreterPaths.length).toBeGreaterThanOrEqual(
      EXPECTED_COLLABORATORS.length,
    );
    for (const relPath of docInterpreterPaths) {
      expect(existsSync(join(REPO_ROOT, relPath)), relPath).toBe(true);
    }

    const eslintSource = readFileSync(ESLINT_CONFIG_PATH, "utf8");
    expect(eslintSource).toContain(
      "packages/spark-engine/src/game/modules/interpreter/**/*.ts",
    );
    expect(eslintSource).toContain(
      "packages/spark-engine/src/game/modules/interpreter/{context,queue,parse,timeline}/**",
    );
    expect(eslintSource).toContain(FACADE_REL);
    for (const ruleFragment of [
      "max-lines",
      "max-lines-per-function",
      "complexity",
      "max-params",
    ]) {
      expect(eslintSource).toContain(ruleFragment);
      expect(doc).toContain(ruleFragment);
    }
  });
});
