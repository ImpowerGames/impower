import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../../../..");
const COMPILER_ROOT = join(REPO_ROOT, "packages/sparkdown/src/compiler");
const DOC_PATH = join(REPO_ROOT, "docs/compiler/compiler-architecture.md");
const ESLINT_CONFIG_PATH = join(REPO_ROOT, "eslint.config.js");

const EXPECTED_COMPILER_DIRS = [
  "builtins",
  "context",
  "diagnostics",
  "documents",
  "inspector",
  "lint",
  "lower",
  "materialize",
  "messages",
  "morph",
  "story",
  "syntax",
  "typecheck",
  "types",
  "validators",
  "workspace",
] as const;

const RETIRED_DIRS = [
  "packages/sparkdown/src/compiler/classes",
  "packages/sparkdown/src/compiler/constants",
  "packages/sparkdown/src/compiler/utils",
  "packages/sparkdown/src/compiler/lower/utils",
] as const;

const PUBLIC_BARRELS = [
  "packages/sparkdown/src/route/index.ts",
  "packages/sparkdown/src/compiler/index.ts",
  "packages/sparkdown/src/compiler/types/index.ts",
  "packages/sparkdown/src/compiler/messages/index.ts",
  "packages/sparkdown/src/compiler/builtins/index.ts",
  "packages/sparkdown/src/compiler/syntax/index.ts",
  "packages/sparkdown/src/compiler/diagnostics/index.ts",
  "packages/sparkdown/src/compiler/documents/index.ts",
  "packages/sparkdown/src/compiler/workspace/index.ts",
  "packages/sparkdown/src/compiler/inspector/index.ts",
  "packages/sparkdown/src/compiler/context/index.ts",
  "packages/sparkdown/src/compiler/story/index.ts",
  "packages/sparkdown/src/compiler/lower/index.ts",
  "packages/sparkdown/src/compiler/morph/index.ts",
  "packages/sparkdown/src/compiler/validators/index.ts",
  "packages/sparkdown/src/compiler/typecheck/index.ts",
] as const;

const STAGE_COLLABORATORS = [
  {
    name: "SparkdownCompiler",
    path: "packages/sparkdown/src/compiler/SparkdownCompiler.ts",
    maxLines: 250,
  },
  {
    name: "CompileSessionTracker",
    path: "packages/sparkdown/src/compiler/CompileSessionTracker.ts",
    maxLines: 900,
  },
  {
    name: "CompilerWorkspace",
    path: "packages/sparkdown/src/compiler/workspace/CompilerWorkspace.ts",
    maxLines: 900,
  },
  {
    name: "StoryAssembler",
    path: "packages/sparkdown/src/compiler/story/StoryAssembler.ts",
    maxLines: 900,
  },
  {
    name: "IncrementalContextBuilder",
    path: "packages/sparkdown/src/compiler/context/IncrementalContextBuilder.ts",
    maxLines: 900,
  },
  {
    name: "ProgramMaterializer",
    path: "packages/sparkdown/src/compiler/materialize/ProgramMaterializer.ts",
    maxLines: 900,
  },
  {
    name: "ProjectValidationRunner",
    path: "packages/sparkdown/src/compiler/validators/ProjectValidationRunner.ts",
    maxLines: 900,
  },
  {
    name: "ProgramValidationStage",
    path: "packages/sparkdown/src/compiler/validators/ProgramValidationStage.ts",
    maxLines: 900,
  },
  {
    name: "DefinitionInspectorService",
    path: "packages/sparkdown/src/compiler/inspector/DefinitionInspectorService.ts",
    maxLines: 900,
  },
] as const;

const nonBlankLineCount = (text: string): number =>
  text.split(/\r?\n/).filter((line) => line.trim().length > 0).length;

const importedSpecifiers = (text: string): string[] =>
  ts.preProcessFile(text, true, true).importedFiles.map((entry) => entry.fileName);

describe("Sparkdown compiler architecture and doc drift guard", () => {
  it("matches the live compiler directory layout and confirms retired legacy folders are absent", () => {
    const liveDirs = readdirSync(COMPILER_ROOT, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    expect(liveDirs).toEqual([...EXPECTED_COMPILER_DIRS]);

    for (const retired of RETIRED_DIRS) {
      expect(existsSync(join(REPO_ROOT, retired)), retired).toBe(false);
    }

    for (const barrel of PUBLIC_BARRELS) {
      expect(existsSync(join(REPO_ROOT, barrel)), barrel).toBe(true);
    }
  });

  it("keeps SparkdownCompiler.ts as a thin coordinator facade and all stage collaborators bounded", () => {
    for (const collaborator of STAGE_COLLABORATORS) {
      const fullPath = join(REPO_ROOT, collaborator.path);
      expect(existsSync(fullPath), collaborator.path).toBe(true);
      const source = readFileSync(fullPath, "utf8");
      expect(nonBlankLineCount(source), collaborator.path).toBeLessThanOrEqual(collaborator.maxLines);
    }

    const compilerSource = readFileSync(
      join(REPO_ROOT, "packages/sparkdown/src/compiler/SparkdownCompiler.ts"),
      "utf8",
    );
    const imports = importedSpecifiers(compilerSource);
    expect(
      imports.filter(
        (spec) =>
          spec.startsWith("@lezer/common") ||
          spec.startsWith("@impower/textmate-grammar-tree") ||
          /(^|\/)(inkjs|lower|morph|lint|typecheck)(\/|$)/.test(spec),
      ),
    ).toEqual([]);
    expect(imports).toEqual(
      expect.arrayContaining([
        "./CompileSessionTracker",
        "./workspace/CompilerWorkspace",
        "./story/StoryAssembler",
        "./context/IncrementalContextBuilder",
        "./materialize/ProgramMaterializer",
        "./validators/ProjectValidationRunner",
        "./validators/ProgramValidationStage",
        "./inspector/DefinitionInspectorService",
      ]),
    );
  });

  it("isolates ported MIT typecheck/luau from Sparkdown and keeps typecheck/bridge free of global edit caches", () => {
    const typecheckEntries = readdirSync(join(COMPILER_ROOT, "typecheck")).sort();
    expect(typecheckEntries).toEqual(["bridge", "index.ts", "luau"]);

    const luauDir = join(COMPILER_ROOT, "typecheck/luau");
    const bridgeDir = join(COMPILER_ROOT, "typecheck/bridge");
    expect(existsSync(join(luauDir, "LICENSE-luau.txt"))).toBe(true);
    expect(existsSync(join(luauDir, "definitions/builtin.json"))).toBe(true);
    expect(existsSync(join(luauDir, "definitions/type-functions.json"))).toBe(true);

    const luauFiles = readdirSync(luauDir).filter((file) => file.endsWith(".ts"));
    expect(luauFiles.length).toBeGreaterThanOrEqual(40);
    for (const file of luauFiles) {
      const source = readFileSync(join(luauDir, file), "utf8");
      const external = importedSpecifiers(source).filter(
        (spec) => !spec.startsWith("./") || /(^|\/)\.\.(\/|$)/.test(spec),
      );
      expect(external, `typecheck/luau/${file}`).toEqual([]);
    }

    const bridgeFiles = readdirSync(bridgeDir).filter((file) => file.endsWith(".ts"));
    expect(bridgeFiles).toEqual(
      expect.arrayContaining([
        "readLuauAst.ts",
        "luauReadTypes.ts",
        "luauLexUtils.ts",
        "LuauTokenizer.ts",
        "luauDocumentCache.ts",
        "LuauParserState.ts",
        "readLuauTypes.ts",
        "readLuauStrings.ts",
        "readLuauExpressions.ts",
        "readLuauStatements.ts",
        "readLuauUnits.ts",
        "LuauDocumentChecker.ts",
        "SparkdownTypechecker.ts",
      ]),
    );
    for (const file of bridgeFiles) {
      const source = readFileSync(join(bridgeDir, file), "utf8");
      expect(source, `typecheck/bridge/${file}`).not.toMatch(/\bnoteLuauDocumentEdit\b/);
      expect(source, `typecheck/bridge/${file}`).not.toMatch(/^let\s+\w+/m);
    }
  });

  it("keeps docs/compiler/compiler-architecture.md aligned with the source tree and eslint.config.js", () => {
    expect(existsSync(DOC_PATH)).toBe(true);
    const doc = readFileSync(DOC_PATH, "utf8");
    expect(doc).toContain("I-3721");
    expect(doc).toContain("I-3727");
    expect(doc).not.toMatch(/(^|\s)#372[1-7]\b/);

    for (const dir of EXPECTED_COMPILER_DIRS) {
      if (dir === "typecheck") {
        expect(doc).toContain("packages/sparkdown/src/compiler/typecheck/luau/");
        expect(doc).toContain("packages/sparkdown/src/compiler/typecheck/bridge/");
      } else {
        expect(doc).toContain(`packages/sparkdown/src/compiler/${dir}/`);
      }
    }

    for (const barrel of PUBLIC_BARRELS) {
      expect(doc).toContain(barrel);
    }

    for (const collaborator of STAGE_COLLABORATORS) {
      expect(doc).toContain(collaborator.name);
      expect(doc).toContain(collaborator.path);
    }

    for (const retired of ["classes/", "constants/", "utils/", "lower/utils/"]) {
      expect(doc).toContain(retired);
    }

    const docPaths = [
      ...new Set(
        doc.match(/packages\/sparkdown\/src\/[A-Za-z0-9_./-]+\.(?:ts|txt|json)/g) ?? [],
      ),
    ];
    expect(docPaths.length).toBeGreaterThanOrEqual(PUBLIC_BARRELS.length + STAGE_COLLABORATORS.length);
    for (const relPath of docPaths) {
      expect(existsSync(join(REPO_ROOT, relPath)), relPath).toBe(true);
    }

    const readerLine = doc.match(/- The CST-to-Luau AST reader is decomposed by concept across([^\n]+)/);
    expect(readerLine).not.toBeNull();
    const documentedReaders = [...readerLine![1]!.matchAll(/`([A-Za-z0-9_-]+\.ts)`/g)].map((m) => m[1]!);
    expect(documentedReaders.length).toBeGreaterThanOrEqual(11);
    for (const readerFile of documentedReaders) {
      expect(existsSync(join(COMPILER_ROOT, "typecheck/bridge", readerFile)), `typecheck/bridge/${readerFile}`).toBe(
        true,
      );
    }

    const classesMatch = doc.match(/- \*\*Classes\*\*[^(]+\(([^)]+)\)/);
    expect(classesMatch).not.toBeNull();
    const documentedClasses = [...classesMatch![1]!.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
    expect(documentedClasses.length).toBeGreaterThanOrEqual(10);
    const allCompilerTsFiles = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) out.push(...allCompilerTsFiles(full));
        else if (entry.name.endsWith(".ts")) out.push(full);
      }
      return out;
    };
    const compilerSources = allCompilerTsFiles(COMPILER_ROOT).map((file) => readFileSync(file, "utf8"));
    for (const className of documentedClasses) {
      const declared = compilerSources.some((src) => new RegExp(`\\bexport\\s+class\\s+${className}\\b`).test(src));
      expect(declared, `documented class ${className}`).toBe(true);
    }

    const eslintSource = readFileSync(ESLINT_CONFIG_PATH, "utf8");
    for (const fragment of [
      "packages/sparkdown/src/compiler/**/*.{ts,mts,cts,js,mjs,cjs}",
      "packages/sparkdown/src/compiler/typecheck/luau/**",
      "packages/sparkdown/src/compiler/SparkdownCompiler.ts",
      'compilerDomainConfigs("lint"',
      'compilerDomainConfigs("morph"',
      'compilerDomainConfigs("typecheck"',
      'compilerDomainConfigs("documents"',
      'compilerDomainConfigs("workspace"',
      'compilerDomainConfigs("story"',
      'compilerDomainConfigs("materialize"',
      'compilerDomainConfigs("context"',
      'compilerDomainConfigs("inspector"',
      "max-lines",
      "max-lines-per-function",
      "complexity",
      "max-params",
    ]) {
      expect(eslintSource, fragment).toContain(fragment);
    }
    for (const ruleFragment of ["max-lines", "max-lines-per-function", "complexity", "max-params"]) {
      expect(doc).toContain(ruleFragment);
    }
  });
});
