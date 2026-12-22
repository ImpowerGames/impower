import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, test } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../../../..");
const CORE_REL = "packages/spark-engine/src/game/core";
const CORE = join(REPO_ROOT, CORE_REL);
const DOC = readFileSync(join(REPO_ROOT, "docs/engine/game-architecture.md"), "utf8");
const FOLDERS = ["program", "execution", "route", "saves", "preview", "debug"];

const COORDINATION = [
  "classes/Game.ts",
  "classes/GameSurface.ts",
  "classes/gameCollaborators.ts",
  "classes/gameContext.ts",
];

const COLLABORATORS = [
  "program/ProgramView.ts",
  "execution/StoryRunner.ts",
  "execution/RunHistoryController.ts",
  "saves/GameSaveStore.ts",
  "saves/SaveValueEditor.ts",
  "route/RoutePlanner.ts",
  "route/PreviewRoutePresenter.ts",
  "preview/GamePreviewController.ts",
  "debug/BreakpointRegistry.ts",
  "debug/DebugInspector.ts",
];

const FILES = [
  ...COORDINATION,
  ...FOLDERS.flatMap((folder) =>
    readdirSync(join(CORE, folder), { recursive: true, encoding: "utf8" })
      .filter((name) => name.endsWith(".ts"))
      .map((name) => `${folder}/${name.split("\\").join("/")}`),
  ),
];

const GIVEN = new Set(["_vm", "_view", "_host", "_parts", "_runner", "_planner", "_scenes", "_beats"]);

const GIVEN_IN: Record<string, readonly string[]> = {
  "execution/StoryRunner.ts": ["_breakpoints"],
  "saves/GameSaveStore.ts": ["_breakpoints", "_checkpoints"],
};

const parse = (file: string): ts.SourceFile =>
  ts.createSourceFile(file, readFileSync(join(CORE, file), "utf8"), ts.ScriptTarget.Latest, true);

const importsOf = (file: string): string[] =>
  ts.preProcessFile(readFileSync(join(CORE, file), "utf8"), true, true).importedFiles.map((entry) => entry.fileName);

const classOf = (source: ts.SourceFile): ts.ClassDeclaration | undefined =>
  source.statements.filter(ts.isClassDeclaration).find((node) =>
    node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword),
  );

const stateOf = (file: string): string[] =>
  (classOf(parse(file))?.members ?? [])
    .filter(ts.isPropertyDeclaration)
    .map((member) => member.name!.getText())
    .filter((name) => name.startsWith("_"));

const ownedBy = (file: string): string[] =>
  stateOf(file).filter((name) => !GIVEN.has(name) && !GIVEN_IN[file]?.includes(name));

const docRowOf = (file: string): string =>
  DOC.split(/\r?\n/).find((line) => line.startsWith("|") && line.split("|").slice(1, 3).join("|").includes(`${CORE_REL}/${file}`)) ?? "";

const BRANCHES = new Set([
  ts.SyntaxKind.IfStatement,
  ts.SyntaxKind.ForStatement,
  ts.SyntaxKind.ForOfStatement,
  ts.SyntaxKind.ForInStatement,
  ts.SyntaxKind.WhileStatement,
  ts.SyntaxKind.DoStatement,
  ts.SyntaxKind.SwitchStatement,
  ts.SyntaxKind.TryStatement,
  ts.SyntaxKind.ArrowFunction,
  ts.SyntaxKind.FunctionExpression,
]);

const beyondDelegating = (source: ts.SourceFile): string[] => {
  const found: string[] = [];
  const holdsBranch = (node: ts.Node): boolean =>
    BRANCHES.has(node.kind) || (ts.forEachChild(node, (child) => holdsBranch(child) || undefined) ?? false);
  for (const statement of source.statements) {
    if (
      !ts.isImportDeclaration(statement) &&
      !ts.isTypeAliasDeclaration(statement) &&
      !ts.isInterfaceDeclaration(statement) &&
      !ts.isClassDeclaration(statement)
    ) {
      found.push(`${statement.getText().slice(0, 40)}: outside the class`);
    }
  }
  for (const member of classOf(source)?.members ?? []) {
    const name = member.name?.getText() ?? "constructor";
    if (name === "adoptCollaborators" && ts.isMethodDeclaration(member)) {
      const other = member.body!.statements.filter(
        (statement) => !/^this\._\w+ = parts\.\w+;$/.test(statement.getText()),
      );
      found.push(...other.map((statement) => `${name}: ${statement.getText()}`));
      continue;
    }
    if (ts.isPropertyDeclaration(member)) {
      const value = member.initializer;
      const body = value && ts.isArrowFunction(value) ? value.body : value;
      if (body && (ts.isBlock(body) || holdsBranch(body))) {
        found.push(`${name}: a value with logic`);
      }
      continue;
    }
    if (!ts.isMethodDeclaration(member) && !ts.isAccessor(member)) {
      found.push(`${name}: neither a field nor a delegate`);
      continue;
    }
    const body = member.body!;
    if (body.statements.length > 2) {
      found.push(`${name}: ${body.statements.length} statements`);
    }
    if (holdsBranch(body)) {
      found.push(`${name}: a branch, a loop or a function`);
    }
  }
  return found;
};

describe("the game and its collaborators", () => {
  test("the scan of GameSurface.ts names logic that belongs in a collaborator", () => {
    const source = ts.createSourceFile(
      "GameSurface.ts",
      [
        "const helper = () => 1;",
        "export abstract class GameSurface {",
        "  protected _a!: A;",
        "  readonly plans = (from: string) => this._a.plan(from);",
        "  protected adoptCollaborators(parts: P) { this._a = parts.a; parts.a.run(); }",
        "  get one() { return this._a.one; }",
        "  two(x: number) { const y = this._a.at(x); return y === null ? null : this._a.json(y); }",
        "  long() { this._a.x(); this._a.y(); this._a.z(); }",
        "  loop() { for (const a of this._a.all) a.x(); }",
        "  map() { return this._a.all.map((a) => a.x); }",
        "}",
      ].join("\n"),
      ts.ScriptTarget.Latest,
      true,
    );
    expect(beyondDelegating(source)).toEqual([
      "const helper = () => 1;: outside the class",
      "adoptCollaborators: parts.a.run();",
      "long: 3 statements",
      "loop: a branch, a loop or a function",
      "map: a branch, a loop or a function",
    ]);
  });

  test("GameSurface.ts only passes calls on", () => {
    expect(beyondDelegating(parse("classes/GameSurface.ts"))).toEqual([]);
  });

  test("gameCollaborators.ts and gameContext.ts hold no state and define no class", () => {
    for (const file of ["classes/gameCollaborators.ts", "classes/gameContext.ts"]) {
      const kept = parse(file).statements.filter(
        (statement) =>
          !ts.isImportDeclaration(statement) &&
          !ts.isInterfaceDeclaration(statement) &&
          !(
            ts.isVariableStatement(statement) &&
            statement.declarationList.declarations.every(
              (declaration) => declaration.initializer && ts.isArrowFunction(declaration.initializer),
            )
          ),
      );
      expect(kept.map((statement) => statement.getText().slice(0, 60)), file).toEqual([]);
    }
  });

  test("the ten collaborators exist and none of them imports the game or the VM's implementation", () => {
    for (const file of COLLABORATORS) {
      expect(existsSync(join(CORE, file)), file).toBe(true);
    }
    for (const file of FILES) {
      const imports = importsOf(file);
      expect(imports.filter((spec) => /(^|\/)ts-vm(\/|$)/.test(spec)), file).toEqual([]);
      if (!file.startsWith("classes/")) {
        expect(imports.filter((spec) => /(^|\/)(Game|GameSurface|gameCollaborators)(\.[cm]?[jt]s)?$/.test(spec)), file).toEqual([]);
      }
    }
  });

  test("only the story runner runs the story", () => {
    const runs = FILES.filter((file) => /\b_?vm\.run\(/.test(readFileSync(join(CORE, file), "utf8")));
    expect(runs).toEqual(["execution/StoryRunner.ts"]);
  });

  test("only stepInstruction runs the story one instruction at a time", () => {
    const methods = classOf(parse("execution/StoryRunner.ts"))!.members.filter(ts.isMethodDeclaration);
    const single = methods.filter((method) => method.body!.getText().includes("steps: 1,"));
    expect(single.map((method) => method.name.getText())).toEqual(["stepInstruction"]);
    for (const name of ["runToStop", "stepInstruction"]) {
      expect(methods.map((method) => method.name.getText())).toContain(name);
      expect(DOC).toContain(`| \`${name}()\` |`);
    }
  });

  test("a collaborator's state is declared in one file only", () => {
    const owners = new Map<string, string[]>();
    for (const file of FILES) {
      for (const name of file.startsWith("classes/") ? stateOf(file) : ownedBy(file)) {
        owners.set(name, [...(owners.get(name) ?? []), file]);
      }
    }
    const shared = [...owners].filter(([, files]) => files.length > 1);
    expect(shared).toEqual([]);
    expect(ownedBy("route/RoutePlanner.ts")).toContain("_routeCheckpoints");
    expect(ownedBy("preview/GamePreviewController.ts")).toContain("_pendingPreview");
  });
});

describe("docs/engine/game-architecture.md", () => {
  test("has a row for every file of the game, naming the state that file owns and no other", () => {
    for (const file of FILES) {
      const row = docRowOf(file);
      expect(row, file).not.toBe("");
      const named = [...row.matchAll(/`(_[A-Za-z]+)`/g)].map((match) => match[1]!);
      const owned = file === "classes/GameSurface.ts" ? [] : file === "classes/Game.ts" ? stateOf(file) : ownedBy(file);
      expect(named.sort(), file).toEqual(owned.sort());
    }
  });

  test("names no file that is gone", () => {
    const paths = new Set([...DOC.matchAll(/packages\/[A-Za-z0-9_/-]+\.ts\b/g)].map((match) => match[0]));
    expect([...paths].filter((path) => !existsSync(join(REPO_ROOT, path)))).toEqual([]);
  });

  test("names every host interface beside the file that declares it", () => {
    const declared = FILES.flatMap((file) =>
      parse(file)
        .statements.filter(ts.isInterfaceDeclaration)
        .map((node) => node.name.text)
        .filter((name) => name.endsWith("Host")),
    );
    const listed = [...DOC.matchAll(/^\| `([A-Za-z]+Host)` \|/gm)].map((match) => match[1]!);
    expect(listed.sort()).toEqual([...declared, "CheckpointHost"].sort());
  });

  test("states the size limits and boundaries eslint.config.js enforces and cites tickets by I-number", () => {
    const config = readFileSync(join(REPO_ROOT, "eslint.config.js"), "utf8");
    const boundary = `${CORE_REL}/{${FOLDERS.join(",")}}/**`;
    expect(DOC).toContain(boundary);
    expect(config).toContain(boundary);
    expect(config).toContain(`${CORE_REL}/classes/{Game,GameSurface,gameCollaborators,gameContext}.ts`);
    expect(DOC).toContain(`${CORE_REL}/**`);
    expect(config).toContain(`"${CORE_REL}/**"`);
    expect(DOC).toMatch(/max-lines: 900.*max-lines-per-function: 100.*complexity: 25.*max-params: 7/);
    expect(DOC).not.toMatch(/(^|[^A-Za-z0-9_/`])#\d+\b/);
    expect(DOC).toMatch(/\bI-3465\b/);
    const baseline = Object.keys(JSON.parse(readFileSync(join(REPO_ROOT, "scripts/size-limits-baseline.json"), "utf8")));
    expect(baseline.filter((path) => FILES.includes(path.slice(CORE_REL.length + 1)))).toEqual([]);
  });
});
