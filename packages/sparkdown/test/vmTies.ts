import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, posix, relative, resolve, sep } from "node:path";
import ts from "typescript";

export const VM_FOLDER = "packages/sparkdown/src/ts-vm/";

export const VM_FACTORY = "packages/sparkdown/test/vmUnderTest.ts";

export const GAME_FACTORY = "packages/spark-engine/test/harness/gameUnderTest.ts";

export const EITHER_STORY_READERS: readonly string[] = [
  "packages/sparkdown/test/program/storyRun.ts",
  "packages/sparkdown/test/runtime/runtimeRecordingHarness.ts",
];

const EXTERNAL_BINDER = "BindExternalFunction";

const EXTERNAL_DECLARED = /^external[ \t]+[A-Za-z_]\w*[ \t]*\(/m;

const ONLY_OVER_THIS_VM = "OVER_TYPESCRIPT_VM";

const WHOLE = "*";

const VM_BACKENDS: readonly Imported[] = [
  { module: "packages/sparkdown/src/program/ProgramVmBackend.ts", name: "STORY_VM_BACKEND" },
];

const TIED_ONLY_BY_EXTERNALS: readonly Imported[] = [
  { module: "packages/sparkdown/test/engineUnderTest.ts", name: "testCompiler" },
  { module: "packages/sparkdown/test/corpus/CorpusStory.ts", name: WHOLE },
  { module: "packages/sparkdown/test/corpus/recordedStory.ts", name: WHOLE },
];

const names = (listed: readonly Imported[], { module, name }: Imported): boolean =>
  listed.some((one) => one.module === module && (one.name === WHOLE || name === WHOLE || one.name === name));

const PACKAGES: readonly [name: string, folder: string][] = [
  ["@impower/sparkdown/", "packages/sparkdown/"],
  ["@impower/spark-engine/", "packages/spark-engine/"],
  ["@impower/spark-web-player/", "packages/spark-web-player/"],
];

interface Imported {
  readonly module: string;
  readonly name: string;
}

interface Declaration {
  readonly uses: ReadonlySet<string>;
  readonly loads: readonly string[];
}

interface TestModule {
  readonly imports: ReadonlyMap<string, Imported>;
  readonly runs: readonly string[];
  readonly loads: readonly string[];
  readonly effects: ReadonlySet<string>;
  readonly bindsExternals: boolean;
  readonly declaresExternals: boolean;
  readonly declarations: ReadonlyMap<string, Declaration>;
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

const declaresExternalIn = (node: ts.Node): boolean =>
  ((ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) && EXTERNAL_DECLARED.test(node.text)) ||
  (ts.forEachChild(node, (child) => declaresExternalIn(child) || undefined) ?? false);

const boundNames = (name: ts.BindingName): string[] =>
  ts.isIdentifier(name)
    ? [name.text]
    : name.elements.flatMap((element) => (ts.isBindingElement(element) ? boundNames(element.name) : []));

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind): boolean =>
  ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === kind);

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
  const runs: string[] = [];
  const declarations = new Map<string, Declaration>();
  const exports = new Map<string, string | Imported>();
  const passedOn: string[] = [];
  const statements: ts.Statement[] = [];
  const moduleAt = (specifier: ts.Expression): string | null =>
    ts.isStringLiteralLike(specifier) ? moduleNamed(repo, specifier.text, path) : null;
  const loadsIn = (node: ts.Node): string[] => {
    const loads: string[] = [];
    const visit = (child: ts.Node): void => {
      const named = ts.isCallExpression(child)
        ? child.arguments[0]
        : ts.isImportTypeNode(child) && ts.isLiteralTypeNode(child.argument) && ts.isStringLiteral(child.argument.literal)
          ? child.argument.literal
          : undefined;
      const module = named ? moduleAt(named) : null;
      if (module !== null) {
        loads.push(module);
      }
      ts.forEachChild(child, visit);
    };
    visit(node);
    return loads;
  };
  const declare = (name: string, node: ts.Node): void => {
    const before = declarations.get(name);
    declarations.set(name, {
      uses: new Set([...(before?.uses ?? []), ...identifiersIn(node)]),
      loads: [...(before?.loads ?? []), ...loadsIn(node)],
    });
  };
  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement)) {
      const module = moduleAt(statement.moduleSpecifier);
      const clause = statement.importClause;
      if (module === null) {
        continue;
      }
      if (!clause) {
        runs.push(module);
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
      declare("default", statement.expression);
      exports.set("default", "default");
      continue;
    }
    const declared = declaredBy(statement);
    if (declared.length === 0) {
      statements.push(statement);
    }
    for (const [name, node] of declared) {
      declare(name, node);
      if (hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
        exports.set(hasModifier(statement, ts.SyntaxKind.DefaultKeyword) ? "default" : name, name);
      }
    }
  }
  const effects = new Set<string>();
  for (const statement of statements) {
    const used = identifiersIn(statement);
    const touched = [...used].filter((name) => declarations.has(name));
    touched.forEach((name) => declare(name, statement));
    if (touched.length === 0) {
      runs.push(...loadsIn(statement));
      used.forEach((name) => effects.add(name));
    }
  }
  const bindsExternals = identifiersIn(file).has(EXTERNAL_BINDER);
  const declaresExternals = declaresExternalIn(file);
  return { imports, runs, loads: loadsIn(file), effects, bindsExternals, declaresExternals, declarations, exports, passedOn };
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
  let followsExternals = false;
  const isTied = ({ module, name }: Imported): boolean => {
    if (module.startsWith(VM_FOLDER) || `${module}/` === VM_FOLDER) {
      return true;
    }
    if (names(VM_BACKENDS, { module, name }) || (module === VM_FACTORY && name === ONLY_OVER_THIS_VM)) {
      return true;
    }
    if (
      module === VM_FACTORY ||
      EITHER_STORY_READERS.includes(module) ||
      (!followsExternals && name !== WHOLE && names(TIED_ONLY_BY_EXTERNALS, { module, name })) ||
      !isTestSupport(module) ||
      !existsSync(join(repo, module))
    ) {
      return false;
    }
    const key = `${module}#${name}`;
    const answer = known.get(key);
    if (answer !== undefined) {
      return answer;
    }
    known.set(key, false);
    const { exports, passedOn, declarations, imports, runs, loads, effects } = moduleOf(module);
    const loadTied = (loaded: readonly string[]): boolean => loaded.some((path) => isTied({ module: path, name: WHOLE }));
    const reaches = (used: Iterable<string>): boolean => {
      const reached = new Set(used);
      for (const name of reached) {
        const imported = imports.get(name);
        const declared = declarations.get(name);
        if (name === EXTERNAL_BINDER || (imported && isTied(imported)) || (declared && loadTied(declared.loads))) {
          return true;
        }
        for (const next of declared?.uses ?? []) {
          reached.add(next);
        }
      }
      return false;
    };
    let tied = false;
    if (loadTied(runs) || reaches(effects)) {
      tied = true;
    } else if (name === WHOLE) {
      tied =
        loadTied(loads) ||
        [...exports.keys()].some((exported) => isTied({ module, name: exported })) ||
        passedOn.some((passed) => isTied({ module: passed, name: WHOLE }));
    } else {
      const exported = exports.get(name);
      if (exported === undefined) {
        tied = passedOn.some((passed) => isTied({ module: passed, name }));
      } else if (typeof exported !== "string") {
        tied = isTied(exported);
      } else {
        tied = reaches([exported]);
      }
    }
    known.set(key, tied);
    return tied;
  };
  return (path) => {
    const { imports, runs, loads, bindsExternals, declaresExternals, exports, passedOn } = moduleOf(path);
    const reached: Imported[] = [
      ...imports.values(),
      ...[...runs, ...loads].map((module) => ({ module, name: WHOLE })),
      ...[...exports.values()].filter((exported) => typeof exported !== "string"),
      ...passedOn.map((module) => ({ module, name: WHOLE })),
    ];
    return [
      ...new Set(
        reached
          .filter((imported) => {
            known.clear();
            followsExternals = declaresExternals && imported.name !== WHOLE;
            return isTied(imported);
          })
          .map(({ module, name }) => `${name} from ${module}`),
      ),
      ...(bindsExternals ? [EXTERNAL_BINDER] : []),
    ];
  };
};

const IN_VM_FOLDER = /(^|\/)sparkdown\/src\/ts-vm(\/|$)/;

export const vmModulesNamedIn = (repo: string, path: string): string[] => {
  const text = readFileSync(join(repo, path), "utf8");
  if (!text.includes("ts-vm") && !text.includes("/test/")) {
    return [];
  }
  const file = parsed(path, text);
  const named = new Set<string>();
  const note = (specifier: string): void => {
    const module = moduleNamed(repo, posix.normalize(specifier).replace(/^(?!\.|@)/, "./"), path);
    const reached = module ?? specifier;
    if (IN_VM_FOLDER.test(reached) || isTestSupport(reached)) {
      named.add(reached);
    }
  };
  file.referencedFiles.forEach(({ fileName }) => note(fileName));
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
      note(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return [...named];
};

export const namesExportedBy = (repo: string, path: string): string[] => {
  const { exports, passedOn } = readModule(repo, path);
  return [...exports.keys(), ...passedOn.map((module) => `* from ${module}`)].sort();
};

const STORY_MEMBERS: readonly string[] = ["story"];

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

const declarationIn = (scope: ts.Node, name: string): ts.Node | undefined => {
  const declares = (declared: ts.VariableDeclaration | ts.ParameterDeclaration): boolean =>
    boundNames(declared.name).includes(name);
  if (ts.isFunctionLike(scope)) {
    return scope.parameters.find((parameter) => ts.isParameter(parameter) && declares(parameter));
  }
  if (ts.isForStatement(scope) || ts.isForOfStatement(scope) || ts.isForInStatement(scope)) {
    const { initializer } = scope;
    return initializer && ts.isVariableDeclarationList(initializer) ? initializer.declarations.find(declares) : undefined;
  }
  return ts.isSourceFile(scope) || ts.isBlock(scope) || ts.isCaseOrDefaultClause(scope)
    ? scope.statements
        .flatMap((statement) => (ts.isVariableStatement(statement) ? [...statement.declarationList.declarations] : []))
        .find(declares)
    : undefined;
};

const declarationOf = (use: ts.Identifier): ts.Node | undefined => {
  for (let scope: ts.Node | undefined = use.parent; scope; scope = scope.parent) {
    const declared = declarationIn(scope, use.text);
    if (declared) {
      return declared;
    }
  }
  return undefined;
};

export const storyReadsIn = (path: string, text: string): string[] => {
  const file = parsed(path, text);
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
  const holdsSave = (declared: ts.Node | undefined): boolean => {
    if (!declared || !ts.isVariableDeclaration(declared) || !declared.initializer) {
      return false;
    }
    const initializer = unwrapped(declared.initializer);
    return (
      ts.isCallExpression(initializer) &&
      (readsJson(initializer.expression) || /^(JSON\.parse|reparse)$/.test(initializer.expression.getText(file)))
    );
  };
  const isSave = (node: ts.Expression): boolean => {
    const inner = unwrapped(node);
    return ts.isIdentifier(inner)
      ? holdsSave(declarationOf(inner))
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
    } else if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const taken = node.parent.parent;
      const fromSave = ts.isVariableDeclaration(taken) && taken.initializer !== undefined && isSave(taken.initializer);
      if (STORY_MEMBERS.includes((node.propertyName ?? node.name).getText(file)) && !fromSave) {
        note(node);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return reads;
};

export const gamesMadeIn = (path: string, text: string): string[] => {
  const file = parsed(path, text);
  const made: string[] = [];
  const names = new Set(["Game"]);
  const isGame = (type: ts.Expression): boolean =>
    ts.isIdentifier(type) ? names.has(type.text) : ts.isPropertyAccessExpression(type) && type.name.text === "Game";
  const visit = (node: ts.Node): void => {
    if (ts.isImportSpecifier(node) && node.propertyName?.text === "Game") {
      names.add(node.name.text);
    }
    if (ts.isNewExpression(node) && isGame(unwrapped(node.expression))) {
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
