import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import ts from "typescript";

export const VM_FOLDER = "packages/sparkdown/src/ts-vm/";

export const VM_FACTORY = "packages/sparkdown/test/vmUnderTest.ts";

export const GAME_FACTORY = "packages/spark-engine/test/harness/gameUnderTest.ts";

export const EITHER_STORY_READERS: readonly string[] = [
  "packages/sparkdown/test/program/storyRun.ts",
  "packages/sparkdown/test/runtime/runtimeRecordingHarness.ts",
];

const WHOLE = "*";

const PACKAGES: readonly [name: string, folder: string][] = [
  ["@impower/sparkdown/", "packages/sparkdown/"],
  ["@impower/spark-engine/", "packages/spark-engine/"],
  ["@impower/spark-web-player/", "packages/spark-web-player/"],
];

interface Imported {
  readonly module: string;
  readonly name: string;
}

interface TestModule {
  readonly imports: ReadonlyMap<string, Imported>;
  readonly loads: readonly string[];
  readonly declarations: ReadonlyMap<string, ReadonlySet<string>>;
  readonly exports: ReadonlyMap<string, string | Imported>;
  readonly passedOn: readonly string[];
}

const slashes = (path: string): string => path.split(sep).join("/");

const parsed = (path: string, text: string): ts.SourceFile =>
  ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

const identifiersIn = (node: ts.Node): Set<string> => {
  const names = new Set<string>();
  const visit = (child: ts.Node): void => {
    if (ts.isIdentifier(child)) {
      names.add(child.text);
    }
    ts.forEachChild(child, visit);
  };
  visit(node);
  return names;
};

const boundNames = (name: ts.BindingName): string[] =>
  ts.isIdentifier(name)
    ? [name.text]
    : name.elements.flatMap((element) => (ts.isBindingElement(element) ? boundNames(element.name) : []));

const isExported = (node: ts.Node): boolean =>
  ts.canHaveModifiers(node) &&
  (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);

const declaredBy = (statement: ts.Statement): [name: string, node: ts.Node][] => {
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations.flatMap((declaration) =>
      boundNames(declaration.name).map((name): [string, ts.Node] => [name, declaration]),
    );
  }
  if (
    ts.isFunctionDeclaration(statement) ||
    ts.isClassDeclaration(statement) ||
    ts.isInterfaceDeclaration(statement) ||
    ts.isTypeAliasDeclaration(statement) ||
    ts.isEnumDeclaration(statement)
  ) {
    return [[statement.name?.text ?? "default", statement]];
  }
  return [];
};

const fileOf = (repo: string, base: string): string => {
  const path = base.replace(/\.js$/, "");
  const candidates = [path, `${path}.ts`, `${path}.tsx`, `${path}/index.ts`];
  return candidates.find((candidate) => {
    const absolute = join(repo, candidate);
    return existsSync(absolute) && statSync(absolute).isFile();
  }) ?? path;
};

const moduleNamed = (repo: string, specifier: string, from: string): string | null => {
  if (specifier.startsWith(".")) {
    return fileOf(repo, slashes(relative(repo, resolve(repo, dirname(from), specifier))));
  }
  const named = PACKAGES.find(([name]) => specifier.startsWith(name));
  return named ? fileOf(repo, `${named[1]}${specifier.slice(named[0].length)}`) : null;
};

const readModule = (repo: string, path: string): TestModule => {
  const file = parsed(path, readFileSync(join(repo, path), "utf8"));
  const imports = new Map<string, Imported>();
  const loads: string[] = [];
  const declarations = new Map<string, Set<string>>();
  const exports = new Map<string, string | Imported>();
  const passedOn: string[] = [];
  const moduleAt = (specifier: ts.Expression): string | null =>
    ts.isStringLiteralLike(specifier) ? moduleNamed(repo, specifier.text, path) : null;
  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement)) {
      const module = moduleAt(statement.moduleSpecifier);
      const clause = statement.importClause;
      if (module === null) {
        continue;
      }
      if (!clause) {
        loads.push(module);
        continue;
      }
      if (clause.name) {
        imports.set(clause.name.text, { module, name: "default" });
      }
      const bindings = clause.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) {
        imports.set(bindings.name.text, { module, name: WHOLE });
      } else if (bindings) {
        for (const element of bindings.elements) {
          imports.set(element.name.text, { module, name: (element.propertyName ?? element.name).text });
        }
      }
      continue;
    }
    if (ts.isExportDeclaration(statement)) {
      const module = statement.moduleSpecifier ? moduleAt(statement.moduleSpecifier) : null;
      const clause = statement.exportClause;
      if (!clause) {
        if (module !== null) {
          passedOn.push(module);
        }
      } else if (ts.isNamespaceExport(clause)) {
        if (module !== null) {
          exports.set(clause.name.text, { module, name: WHOLE });
        }
      } else {
        for (const element of clause.elements) {
          const name = (element.propertyName ?? element.name).text;
          if (module !== null) {
            exports.set(element.name.text, { module, name });
          } else if (!statement.moduleSpecifier) {
            exports.set(element.name.text, name);
          }
        }
      }
      continue;
    }
    if (ts.isExportAssignment(statement)) {
      declarations.set("default", identifiersIn(statement.expression));
      exports.set("default", "default");
      continue;
    }
    for (const [name, node] of declaredBy(statement)) {
      declarations.set(name, new Set([...(declarations.get(name) ?? []), ...identifiersIn(node)]));
      if (isExported(statement)) {
        exports.set(name, name);
      }
    }
  }
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0]) {
      const module = moduleAt(node.arguments[0]);
      if (module !== null) {
        loads.push(module);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return { imports, loads, declarations, exports, passedOn };
};

const isTestSupport = (module: string): boolean => /^packages\/[^/]+\/test\/.+\.tsx?$/.test(module);

export const tiesTo = (repo: string): ((path: string) => string[]) => {
  const modules = new Map<string, TestModule>();
  const moduleOf = (path: string): TestModule => {
    let module = modules.get(path);
    if (!module) {
      module = readModule(repo, path);
      modules.set(path, module);
    }
    return module;
  };
  const known = new Map<string, boolean>();
  const isTied = ({ module, name }: Imported): boolean => {
    if (module.startsWith(VM_FOLDER) || `${module}/` === VM_FOLDER) {
      return true;
    }
    if (module === VM_FACTORY || EITHER_STORY_READERS.includes(module) || !isTestSupport(module) || !existsSync(join(repo, module))) {
      return false;
    }
    const key = `${module}#${name}`;
    const answer = known.get(key);
    if (answer !== undefined) {
      return answer;
    }
    known.set(key, false);
    const { exports, passedOn, declarations, imports, loads } = moduleOf(module);
    let tied = false;
    if (name === WHOLE) {
      tied =
        loads.some((loaded) => isTied({ module: loaded, name: WHOLE })) ||
        [...exports.keys()].some((exported) => isTied({ module, name: exported })) ||
        passedOn.some((passed) => isTied({ module: passed, name: WHOLE }));
    } else {
      const exported = exports.get(name);
      if (exported === undefined) {
        tied = passedOn.some((passed) => isTied({ module: passed, name }));
      } else if (typeof exported !== "string") {
        tied = isTied(exported);
      } else {
        const reached = new Set([exported]);
        for (const reachedName of reached) {
          const imported = imports.get(reachedName);
          if (imported && isTied(imported)) {
            tied = true;
            break;
          }
          for (const next of declarations.get(reachedName) ?? []) {
            reached.add(next);
          }
        }
      }
    }
    known.set(key, tied);
    return tied;
  };
  return (path) => {
    const { imports, loads, exports, passedOn } = moduleOf(path);
    const reached: Imported[] = [
      ...imports.values(),
      ...loads.map((module) => ({ module, name: WHOLE })),
      ...[...exports.values()].filter((exported) => typeof exported !== "string"),
      ...passedOn.map((module) => ({ module, name: WHOLE })),
    ];
    return [
      ...new Set(
        reached
          .filter((imported) => {
            known.clear();
            return isTied(imported);
          })
          .map(({ module, name }) => `${name} from ${module}`),
      ),
    ];
  };
};

const STORY_MEMBERS: readonly string[] = ["story", "programStory", "hookDirectStoryRuns"];

const unwrapped = (node: ts.Expression): ts.Expression => {
  let inner = node;
  while (
    ts.isParenthesizedExpression(inner) ||
    ts.isAsExpression(inner) ||
    ts.isNonNullExpression(inner) ||
    ts.isSatisfiesExpression(inner)
  ) {
    inner = inner.expression;
  }
  return inner;
};

export const storyReadsIn = (path: string, text: string): string[] => {
  const file = parsed(path, text);
  const saves = new Set<string>();
  const readsJson = (node: ts.Node): boolean => {
    let found = false;
    const visit = (child: ts.Node): void => {
      found ||=
        ts.isCallExpression(child) &&
        ts.isPropertyAccessExpression(child.expression) &&
        child.expression.getText(file) === "JSON.parse";
      ts.forEachChild(child, visit);
    };
    visit(node);
    return found;
  };
  const collect = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const initializer = unwrapped(node.initializer);
      if (ts.isCallExpression(initializer) && (readsJson(initializer.expression) || /^(JSON\.parse|reparse)$/.test(initializer.expression.getText(file)))) {
        saves.add(node.name.text);
      }
    }
    ts.forEachChild(node, collect);
  };
  collect(file);
  const isSave = (node: ts.Expression): boolean => {
    const inner = unwrapped(node);
    return ts.isIdentifier(inner)
      ? saves.has(inner.text)
      : ts.isCallExpression(inner) && inner.expression.getText(file) === "JSON.parse";
  };
  const reads: string[] = [];
  const note = (node: ts.Node): void => {
    reads.push(`line ${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}: ${node.getText(file)}`);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) && STORY_MEMBERS.includes(node.name.text) && !isSave(node.expression)) {
      note(node);
    } else if (
      ts.isElementAccessExpression(node) &&
      ts.isStringLiteralLike(node.argumentExpression) &&
      STORY_MEMBERS.includes(node.argumentExpression.text) &&
      !isSave(node.expression)
    ) {
      note(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return reads;
};

export const gamesMadeIn = (path: string, text: string): string[] => {
  const file = parsed(path, text);
  const made: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "Game") {
      made.push(`line ${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return made;
};

export const testSourcesOf = (repo: string): string[] => {
  const packages = join(repo, "packages");
  const under = (folder: string): string[] =>
    readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        return entry.name === "node_modules" ? [] : under(path);
      }
      return /\.tsx?$/.test(entry.name) ? [slashes(relative(repo, path))] : [];
    });
  return readdirSync(packages)
    .map((name) => join(packages, name, "test"))
    .filter((folder) => existsSync(folder))
    .flatMap(under);
};
