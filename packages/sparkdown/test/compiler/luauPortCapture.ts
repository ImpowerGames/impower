import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { UPSTREAM_CASES as AUTOCOMPLETE_CASES } from "../../../sparkdown-language-server/test/providers/autocompleteUpstreamCases";

const __dirname = dirname(fileURLToPath(import.meta.url));
const LINT_ROOT = join(__dirname, "..", "luau-conformance");
const AUTOCOMPLETE_ROOT = join(__dirname, "../../../sparkdown-language-server/test/providers");

const LINT_DOCUMENT_HELPERS = new Set(["diagnose", "diagnoseDetailed", "diagnoseWithLints", "lintMessages"]);
const AUTOCOMPLETE_HELPERS = new Set(["complete", "labelsAt"]);
const TYPED_AUTOCOMPLETE_HELPERS = new Set(["inFunction", "inLuauFile", "inBothPlaces"]);

interface Harness {
  module: string;
  records: (exported: string) => boolean;
  standIn?: (args: unknown[]) => unknown;
}

const LINT_HARNESSES: Harness[] = [
  {
    module: "./diagnosticTestHarness",
    records: (exported) => exported.endsWith("InFunction") || LINT_DOCUMENT_HELPERS.has(exported),
  },
];

const AUTOCOMPLETE_HARNESSES: Harness[] = [
  { module: "./completionHarness", records: (exported) => AUTOCOMPLETE_HELPERS.has(exported) },
  {
    module: "./typedCompletionHarness",
    records: (exported) => TYPED_AUTOCOMPLETE_HELPERS.has(exported),
    standIn: async ([, check]) => {
      if (typeof check === "function") await check(anything());
      return anything();
    },
  },
];

export interface CapturedSnippet {
  source: "lint" | "autocomplete";
  file: string;
  scope: string;
  kind: "body" | "document";
  text: string;
}

export interface PortCapture {
  snippets: CapturedSnippet[];
  unreached: string[];
  aborted: string[];
}

interface Context {
  scope: string;
}

function anything(): unknown {
  const target = function () {};
  const proxy: unknown = new Proxy(target, {
    get: (_, key) => {
      if (key === Symbol.iterator) return function* () {};
      if (key === Symbol.toPrimitive) return () => "";
      if (key === "then") return undefined;
      return proxy;
    },
    apply: () => proxy,
    construct: () => proxy as object,
  });
  return proxy;
}

interface RunState {
  file: string;
  pending: Promise<unknown>[];
  aborted: string[];
  inScope: () => boolean;
}

function settle(body: () => unknown, state: RunState, title: string): void {
  const abort = (error: unknown) => {
    if (!state.inScope()) return;
    state.aborted.push(`${state.file}: ${title}: ${error instanceof Error ? error.message : String(error)}`);
  };
  try {
    const result = body();
    if (result && typeof (result as Promise<unknown>).then === "function") {
      state.pending.push((result as Promise<unknown>).catch(abort));
    }
  } catch (error) {
    abort(error);
  }
}

type Body = (...args: unknown[]) => unknown;

function runner(state: RunState): unknown {
  const run = (name: unknown, body?: Body) => {
    if (typeof body === "function") settle(() => body(), state, String(name));
  };
  return new Proxy(run, {
    get: (_, key) => {
      if (key === "each") {
        return (rows: unknown[]) => (name: unknown, body: Body) => {
          rows.forEach((row, i) => settle(() => body(...(Array.isArray(row) ? row : [row])), state, `${String(name)} [row ${i + 1}]`));
        };
      }
      if (key === "todo") return () => undefined;
      return runner(state);
    },
  });
}

function parse(file: string, text = readFileSync(file, "utf8")): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
}

function importsFrom(source: ts.SourceFile, module: string): Map<string, string> {
  const names = new Map<string, string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || (statement.moduleSpecifier as ts.StringLiteral).text !== module) continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const element of bindings.elements) names.set(element.name.text, (element.propertyName ?? element.name).text);
  }
  return names;
}

function callsAny(node: ts.Node, names: Set<string>): boolean {
  let found = false;
  const visit = (n: ts.Node): void => {
    if (found) return;
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && names.has(n.expression.text)) found = true;
    else ts.forEachChild(n, visit);
  };
  visit(node);
  return found;
}

function siteCallees(source: ts.SourceFile, recording: Set<string>): Set<string> {
  const callees = new Set(recording);
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name && callsAny(statement, recording)) callees.add(statement.name.text);
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.initializer && callsAny(declaration.initializer, recording)) {
        callees.add(declaration.name.text);
      }
    }
  }
  return callees;
}

interface Edit {
  from: number;
  to: number;
  text: string;
}

function applyEdits(text: string, edits: Edit[]): string {
  let out = text;
  for (const edit of [...edits].sort((a, b) => b.from - a.from || b.to - a.to)) {
    out = out.slice(0, edit.from) + edit.text + out.slice(edit.to);
  }
  return out;
}

function markSites(source: ts.SourceFile, node: ts.Node, callees: Set<string>, sites: string[], edits: Edit[]): void {
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && callees.has(n.expression.text)) {
      const id = sites.length;
      sites.push(`${source.fileName.split(/[\\/]/).pop()}:${source.getLineAndCharacterOfPosition(n.getStart()).line + 1}`);
      edits.push({ from: n.expression.getStart(), to: n.expression.end, text: `__site(${id}, ${n.expression.text})` });
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
}

const LUAU_CASE = /^\/\/ Luau: (.+)$/gm;
const SPARKDOWN_GROUP = /^\/\/ Sparkdown\b/;

function luauCaseGroups(source: ts.SourceFile): Map<ts.Statement, string[]> {
  const groups = new Map<ts.Statement, string[]>();
  let current: string[] = [];
  for (const statement of source.statements) {
    const comments = (ts.getLeadingCommentRanges(source.text, statement.pos) ?? []).map((range) =>
      source.text.slice(range.pos, range.end),
    );
    const cases = comments.flatMap((comment) => [...comment.matchAll(LUAU_CASE)].map((m) => m[1]!.trim()));
    if (cases.length) current = cases;
    else if (comments.length && SPARKDOWN_GROUP.test(comments[0]!)) current = [];
    if (current.length && !ts.isImportDeclaration(statement)) groups.set(statement, current);
  }
  return groups;
}

function upstreamCaseKey(call: ts.CallExpression): string | undefined {
  const callee = call.expression;
  const bug = ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === "upstreamCase";
  if (!bug && !(ts.isIdentifier(callee) && callee.text === "upstreamCase")) return undefined;
  const key = call.arguments[bug ? 1 : 0];
  return key && (ts.isStringLiteral(key) || ts.isNoSubstitutionTemplateLiteral(key)) ? key.text : undefined;
}

function resolveImport(from: string, specifier: string): string {
  if (!specifier.startsWith(".")) return specifier;
  const base = join(dirname(from), specifier);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")]) {
    if (/\.tsx?$/.test(candidate) && existsSync(candidate)) return candidate;
  }
  return base;
}

async function loadImports(path: string, source: ts.SourceFile): Promise<Map<string, unknown>> {
  const modules = new Map<string, unknown>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || statement.importClause?.isTypeOnly) continue;
    const specifier = (statement.moduleSpecifier as ts.StringLiteral).text;
    if (specifier === "vitest" || modules.has(specifier)) continue;
    modules.set(specifier, await import(/* @vite-ignore */ resolveImport(path, specifier)));
  }
  return modules;
}

async function runPort(
  path: string,
  text: string,
  harnesses: Harness[],
  scopes: (source: ts.SourceFile, callees: Set<string>, sites: string[], edits: Edit[]) => void,
  record: (helper: string, args: unknown[], context: Context | undefined) => void,
  inScope: (context: Context | undefined) => boolean,
  contexts: AsyncLocalStorage<Context>,
  capture: PortCapture,
): Promise<void> {
  const source = parse(path, text);
  const modules = await loadImports(path, source);
  const recorders = harnesses.flatMap(({ module, records }) =>
    [...importsFrom(source, module)].filter(([, exported]) => records(exported)).map(([local]) => local),
  );
  const callees = siteCallees(source, new Set(recorders));
  const sites: string[] = [];
  const edits: Edit[] = [];
  scopes(source, callees, sites, edits);
  const visit = (node: ts.Node): void => {
    if (ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword) {
      edits.push({ from: node.getStart(), to: node.end, text: "__importMeta" });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  const reached = new Set<number>();
  const code = ts.transpileModule(applyEdits(source.text, edits), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const aborted: string[] = [];
  const state: RunState = {
    file: path.split(/[\\/]/).pop()!,
    pending: [],
    aborted,
    inScope: () => inScope(contexts.getStore()),
  };
  const recorded = ({ module, records, standIn }: Harness) => new Proxy((modules.get(module) ?? {}) as Record<string, unknown>, {
    get: (real, key) => {
      if (typeof key !== "string") return undefined;
      if (key === "upstreamCase") {
        const upstreamCase = (scope: string, title: string, body: Body) =>
          contexts.run({ scope }, () => settle(() => body(), state, `${scope}: ${title}`));
        return Object.assign(upstreamCase, {
          bug: (_bug: unknown, scope: string, title: string, body: Body) => upstreamCase(scope, title, body),
        });
      }
      if (key === "sparkdownBug") {
        return (_bugs: unknown, title: string, body: Body) => contexts.run({ scope: "" }, () => settle(() => body(), state, title));
      }
      if (records(key)) {
        return (...args: unknown[]) => {
          record(key, args, contexts.getStore());
          return standIn ? standIn(args) : (real[key] as Body)(...args);
        };
      }
      return real[key];
    },
  });
  const harnessModules = new Map(harnesses.map((harness) => [harness.module, recorded(harness)]));
  const expect = new Proxy(
    (value: unknown) => {
      if (typeof value === "function") settle(() => (value as Body)(), state, "a function handed to expect");
      return anything();
    },
    { get: () => anything() },
  );
  const vitest = { describe: runner(state), test: runner(state), it: runner(state), expect, vi: anything() };
  const requireStub = (specifier: string) =>
    specifier === "vitest" ? vitest : (harnessModules.get(specifier) ?? modules.get(specifier));
  const module = { exports: {} };
  const site = (id: number, fn: unknown) => {
    reached.add(id);
    return fn;
  };
  const context = (scope: string, body: () => void) => contexts.run({ scope }, body);
  try {
    new Function("require", "module", "exports", "__site", "__context", "__importMeta", code)(
      requireStub,
      module,
      module.exports,
      site,
      context,
      { url: pathToFileURL(path).href },
    );
  } catch (error) {
    capture.aborted.push(`${state.file}: the file did not run: ${error instanceof Error ? error.message : String(error)}`);
  }
  for (let settled = 0; settled < state.pending.length; ) {
    const batch = state.pending.slice(settled);
    settled = state.pending.length;
    await Promise.all(batch);
  }
  capture.aborted.push(...aborted);
  sites.forEach((where, id) => {
    if (!reached.has(id)) capture.unreached.push(where);
  });
}

export async function captureLintPort(
  file: string,
  text: string,
  capture: PortCapture = { snippets: [], unreached: [], aborted: [] },
  contexts = new AsyncLocalStorage<Context>(),
): Promise<PortCapture> {
  await runPort(
    join(LINT_ROOT, file),
    text,
    LINT_HARNESSES,
    (source, callees, sites, edits) => {
      for (const [statement, cases] of luauCaseGroups(source)) {
        markSites(source, statement, callees, sites, edits);
        if (!ts.isExpressionStatement(statement)) continue;
        edits.push({ from: statement.getStart(), to: statement.getStart(), text: `__context(${JSON.stringify(cases.join(", "))}, () => {\n` });
        edits.push({ from: statement.end, to: statement.end, text: "\n});" });
      }
    },
    (helper, args, context) => {
      if (!context || typeof args[0] !== "string") return;
      const kind = helper.endsWith("InFunction") ? "body" : "document";
      capture.snippets.push({ source: "lint", file, scope: context.scope, kind, text: args[0] });
    },
    (context) => context !== undefined,
    contexts,
    capture,
  );
  return capture;
}

export async function capturePortSnippets(): Promise<PortCapture> {
  const capture: PortCapture = { snippets: [], unreached: [], aborted: [] };
  const contexts = new AsyncLocalStorage<Context>();

  const lintFiles = readdirSync(LINT_ROOT).filter((f) => /^Lint.*\.test\.ts$/.test(f)).sort();
  for (const file of lintFiles) {
    await captureLintPort(file, readFileSync(join(LINT_ROOT, file), "utf8"), capture, contexts);
  }

  const autocompleteFiles = readdirSync(AUTOCOMPLETE_ROOT).filter((f) => /^autocomplete.*\.test\.ts$/.test(f)).sort();
  for (const file of autocompleteFiles) {
    const path = join(AUTOCOMPLETE_ROOT, file);
    await runPort(
      path,
      readFileSync(path, "utf8"),
      AUTOCOMPLETE_HARNESSES,
      (source, callees, sites, edits) => {
        const visit = (node: ts.Node): void => {
          if (ts.isCallExpression(node)) {
            const key = upstreamCaseKey(node);
            if (key !== undefined && AUTOCOMPLETE_CASES[key]?.status === "ported") {
              markSites(source, node.arguments[node.arguments.length - 1]!, callees, sites, edits);
              return;
            }
          }
          ts.forEachChild(node, visit);
        };
        visit(source);
      },
      (helper, args, context) => {
        if (!context || AUTOCOMPLETE_CASES[context.scope]?.status !== "ported" || typeof args[0] !== "string") return;
        const kind = TYPED_AUTOCOMPLETE_HELPERS.has(helper) ? "body" : "document";
        capture.snippets.push({ source: "autocomplete", file, scope: context.scope, kind, text: args[0] });
      },
      (context) => context !== undefined && AUTOCOMPLETE_CASES[context.scope]?.status === "ported",
      contexts,
      capture,
    );
  }
  return capture;
}
