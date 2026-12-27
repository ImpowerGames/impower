import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, test } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../../../..");
const UI_REL = "packages/spark-engine/src/game/modules/ui";
const UI = join(REPO_ROOT, UI_REL);
const DOC = readFileSync(join(REPO_ROOT, "docs/engine/ui-architecture.md"), "utf8");
const LAYERS = ["state", "inspect", "tree", "media", "reactive", "compose", "channels", "navigation"];
const MODULE = "classes/UIModule.ts";
const BESIDE = ["utils/templatedScopes.ts", "utils/liveClears.ts", "utils/liveStreamSettings.ts"];

const filesIn = (folder: string): string[] =>
  readdirSync(join(UI, folder), { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".ts"))
    .map((name) => `${folder}/${name.split("\\").join("/")}`);

const WIRING = filesIn("wiring");
const FILES = [MODULE, ...WIRING, ...LAYERS.flatMap(filesIn), ...BESIDE];

const parseText = (name: string, text: string): ts.SourceFile =>
  ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);

const parse = (file: string): ts.SourceFile => parseText(file, readFileSync(join(UI, file), "utf8"));

const isStatic = (member: ts.PropertyDeclaration): boolean =>
  member.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.StaticKeyword) ?? false;

const namesACollaborator = (member: ts.PropertyDeclaration): boolean =>
  /^(this\.parts\.\w+|createUICollaborators\()/.test(member.initializer?.getText() ?? "");

const stateOf = (source: ts.SourceFile): string[] => [
  ...source.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => [...statement.declarationList.declarations])
    .filter(
      (declaration) =>
        !(ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) ||
        /^new WeakMap\b/.test(declaration.initializer?.getText() ?? ""),
    )
    .map((declaration) => declaration.name.getText()),
  ...source.statements
    .filter(ts.isClassDeclaration)
    .flatMap((node) => [...node.members])
    .filter(ts.isPropertyDeclaration)
    .filter((member) => !isStatic(member) && !namesACollaborator(member))
    .map((member) => member.name.getText()),
];

const responsibilitiesOf = (file: string): string => {
  const row = DOC.split(/\r?\n/).find((line) => line.startsWith(`| \`${UI_REL}/${file}\` |`));
  return row?.split("|")[2]?.trim() ?? "";
};

const stateNamedFor = (file: string): string[] => {
  const [first = ""] = responsibilitiesOf(file).split(/\.(?= |$)/);
  return [...first.matchAll(/`([^`]+)`/g)].map((match) => match[1]!);
};

const builderRows = (): [string, string[]][] =>
  [...DOC.matchAll(/^\| `(wire\w+)` \| (.+) \|$/gm)].map((match) => [
    match[1]!,
    [...match[2]!.matchAll(/`(\w+)`/g)].map((name) => name[1]!),
  ]);

const assignedIn = (builder: ts.Node): string[] => {
  const assigned: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const name = /^ui\.(\w+)$/.exec(node.left.getText())?.[1];
      if (name) {
        assigned.push(name);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(builder);
  return assigned;
};

const builders = (): Map<string, string[]> =>
  new Map(
    WIRING.flatMap((file) =>
      parse(file)
        .statements.filter(ts.isVariableStatement)
        .flatMap((statement) => [...statement.declarationList.declarations])
        .filter((declaration) => declaration.name.getText().startsWith("wire"))
        .map((declaration): [string, string[]] => [declaration.name.getText(), assignedIn(declaration)]),
    ),
  );

const buildOrder = (): string[] =>
  [...readFileSync(join(UI, "wiring/createUICollaborators.ts"), "utf8").matchAll(/^ {2}(wire\w+)\(host, ui\);$/gm)].map(
    (match) => match[1]!,
  );

describe("the UI module and its collaborators", () => {
  test("the scan of a file's state finds fields and module variables, and leaves out the names of collaborators", () => {
    const source = parseText(
      "Sample.ts",
      [
        "const LIMIT = 3;",
        "const NAMES = new Set(['a']);",
        "const byProgram = new WeakMap<object, number>();",
        "let last = 0;",
        "export class Sample {",
        "  static readonly KINDS = NAMES;",
        "  protected readonly parts = createUICollaborators({});",
        "  readonly text = this.parts.text;",
        "  readonly shown = new Map();",
        "  protected _open?: string;",
        "  #seen = 0;",
        "  constructor(protected readonly _store: Store) {}",
        "  get open() { return this._open; }",
        "}",
      ].join("\n"),
    );
    expect(stateOf(source)).toEqual(["byProgram", "last", "shown", "_open", "#seen"]);
  });

  test("the wiring holds no state and defines no class", () => {
    for (const file of WIRING) {
      const source = parse(file);
      expect(stateOf(source), file).toEqual([]);
      expect(source.statements.filter(ts.isClassDeclaration), file).toEqual([]);
    }
  });

  test("the builders create every collaborator that UICollaborators lists, once and in its order", () => {
    const listed = parse("wiring/UICollaborators.ts")
      .statements.filter(ts.isInterfaceDeclaration)
      .find((node) => node.name.text === "UICollaborators")!
      .members.map((member) => member.name!.getText());
    const created = builders();
    expect(buildOrder().flatMap((name) => created.get(name) ?? [name])).toEqual(listed);
    expect([...created.keys()].sort()).toEqual(buildOrder().sort());
  });
});

describe("docs/engine/ui-architecture.md", () => {
  test.each(FILES)("has a row for %s that names its state and no other", (file) => {
    expect(responsibilitiesOf(file)).not.toBe("");
    const owned = stateOf(parse(file));
    expect(stateNamedFor(file).sort()).toEqual(owned.sort());
    if (owned.length === 0) {
      expect(responsibilitiesOf(file)).toMatch(/^No state\. /);
    }
  });

  test("names no file that is gone", () => {
    const paths = new Set(
      [...DOC.matchAll(/\b(?:docs|packages|scripts|test)\/[\w./-]+\.(?:ts|mjs|json|md)\b/g)].map((match) => match[0]),
    );
    expect(paths).toContain("packages/spark-engine/test/ui/uiArchitecture.test.ts");
    expect(paths).toContain("test/eslint.config.test.mjs");
    expect([...paths].filter((path) => !existsSync(join(REPO_ROOT, path)))).toEqual([]);
  });

  test("lists the builders in the order they run, with what each one creates", () => {
    const created = builders();
    expect(builderRows()).toEqual(buildOrder().map((name) => [name, created.get(name)]));
  });

  test("has a row for every hook of UIModule", () => {
    const hooks = parse(MODULE)
      .statements.filter(ts.isClassDeclaration)
      .flatMap((node) => [...node.members])
      .filter(ts.isMethodDeclaration)
      .map((member) => member.name.getText())
      .filter((name) => /^on[A-Z]/.test(name));
    const listed = [...DOC.matchAll(/^\| (`on\w+`(?:, `on\w+`)*) \|/gm)].flatMap((match) =>
      [...match[1]!.matchAll(/`(\w+)`/g)].map((name) => name[1]!),
    );
    expect(listed.sort()).toEqual(hooks.sort());
  });

  test("states the size limits and the boundaries that eslint.config.js enforces, and cites tickets by I-number", () => {
    const config = readFileSync(join(REPO_ROOT, "eslint.config.js"), "utf8");
    for (const boundary of [`${UI_REL}/{${LAYERS.join(",")}}/**`, `${UI_REL}/wiring/**`, `${UI_REL}/**`, `${UI_REL}/${MODULE}`]) {
      expect(DOC).toContain(boundary);
      expect(config).toContain(boundary);
    }
    expect(DOC).toMatch(/max-lines: 900.*max-lines-per-function: 100.*complexity: 25.*max-params: 7/);
    expect(DOC).not.toMatch(/(^|[^A-Za-z0-9_/`])#\d+\b/);
    expect(DOC).toMatch(/\bI-3469\b/);
    const baseline = Object.keys(JSON.parse(readFileSync(join(REPO_ROOT, "scripts/size-limits-baseline.json"), "utf8")));
    expect(baseline.filter((path) => FILES.includes(path.slice(UI_REL.length + 1)))).toEqual([]);
  });
});
