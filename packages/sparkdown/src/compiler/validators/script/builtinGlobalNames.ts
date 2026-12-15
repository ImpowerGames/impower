import { findOwnDeclarationName } from "../../lower/utils/findOwnDeclarationName";
import { AstExprGlobal, AstExprLocal, AstStatFunction, AstStatLocalFunction, AstStatSparkdownExplicit, type AstStat } from "../../typecheck/Ast";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { childEndingWith, declares, EXPLICIT, findWithin, FLOWS, scopeOf, statementsOf } from "../../utils/declarationOnly";
import { diagnosticMarkup } from "../../utils/diagnosticMarkup";
import { indexOfWord } from "../../utils/indexOfWord";
import { nodeNameSet } from "../../utils/nodeNameSet";
import type { NodeView, Outcome, ScriptRule } from "../contracts";
import { scriptReader } from "../viewReader";

export const BUILTIN_GLOBAL_NAME_CODE = "builtin-global-name";

type Read = (from: number, to: number) => string;

interface StoryFlow {
  name: string;
  from: number;
  to: number;
}

type LastEntry = "none" | "scene" | "branch" | "text";

const FUNCTIONS: ReadonlySet<string> = nodeNameSet(["LuauFunctionDefinition", "LuauFunctionAttributes"]);
const ATTRIBUTED: ReadonlySet<string> = nodeNameSet(["LuauFunctionAttributes"]);
const ATTRIBUTES: ReadonlySet<string> = nodeNameSet(["LuauAttribute"]);
const SEPARATORS: ReadonlySet<string> = nodeNameSet(["LuauSemicolonSeparator"]);
const EXTERNALS: ReadonlySet<string> = nodeNameSet(["LuauExternalDeclaration"]);

const definitionOf = (node: NodeView): NodeView =>
  ATTRIBUTED.has(node.name) ? (findWithin(node, "LuauFunctionDefinition") ?? node) : node;

function namedInItsBody(definition: NodeView): boolean {
  const content = childEndingWith(definition, "_content");
  return content !== undefined && !content.children().some((child) => child.name === "LuauFunctionParameters");
}

function spanning(name: string, node: NodeView): StoryFlow {
  const text = node.text();
  return { name, from: node.from + text.length - text.trimStart().length, to: node.from + text.trimEnd().length };
}

function globalFunctionName(statement: AstStat): string | undefined {
  if (statement instanceof AstStatSparkdownExplicit) return globalFunctionName(statement.statement);
  if (statement instanceof AstStatLocalFunction) return statement.isConst ? statement.name.name : undefined;
  if (!(statement instanceof AstStatFunction)) return undefined;
  if (statement.name instanceof AstExprGlobal) return statement.name.name;
  return statement.name instanceof AstExprLocal ? statement.name.local.name : undefined;
}

function globalFunctions(statement: NodeView, inFlow: boolean, last: LastEntry, read: Read): { functions: StoryFlow[]; open: boolean } {
  const none = { functions: [], open: false };
  const marked = EXPLICIT.has(statement.name);
  const content = marked ? childEndingWith(statement, "_content") : undefined;
  const parts = content ? statementsOf(content).filter((part) => !ATTRIBUTES.has(part.name)) : [statement];
  const node = parts.find((part) => FUNCTIONS.has(part.name));
  if (!node || (marked && !inFlow && !declares(statement, read))) return none;
  const definition = definitionOf(node);
  const isChained = parts.length > 1 || (content?.children().some((child) => SEPARATORS.has(child.name)) ?? false);
  if (!isChained && scopeOf(node, read) === "local") return none;
  let name = findOwnDeclarationName(definition)?.text().trim();
  if (isChained || (!name && namedInItsBody(definition))) {
    const chain = statement.luauStatements();
    const functions = chain.flatMap(({ statement: part, from, to }) => {
      const partName = globalFunctionName(part);
      return partName ? [{ name: partName, from, to }] : [];
    });
    if (chain.length > 1) return { functions: inFlow && last !== "text" ? [] : functions, open: false };
    name = functions[0]?.name;
  }
  if (!name) return none;
  return { functions: [spanning(name, statement)], open: !childEndingWith(definition, "_end") };
}

function storyFlows(statements: readonly NodeView[], read: Read): StoryFlow[] {
  const flows: StoryFlow[] = [];
  let depth = 0;
  let last: LastEntry = "none";
  for (const statement of statements) {
    if (statement.name === "LuauEndKeyword") {
      depth = Math.max(0, depth - 1);
    } else if (FLOWS.has(statement.name)) {
      depth += 1;
      const isScene = statement.name === "Scene";
      if (!isScene && last === "scene") continue;
      const nameNode = findWithin(statement, isScene ? "SceneDeclarationName" : "BranchDeclarationName");
      if (!nameNode) continue;
      last = isScene ? "scene" : "branch";
      flows.push(spanning(nameNode.text().trim(), statement));
    } else if (EXTERNALS.has(statement.name)) {
      last = "text";
    } else {
      const { functions, open } = globalFunctions(statement, depth > 0, last, read);
      flows.push(...functions);
      if (open) last = "scene";
    }
  }
  return flows;
}

function nameRange(flow: StoryFlow, read: Read, end: number): { from: number; to: number } {
  const lineFrom = read(0, flow.from).lastIndexOf("\n") + 1;
  const [line = ""] = read(lineFrom, end).split("\n", 1);
  const at = indexOfWord(line, flow.name);
  return at < 0 ? flow : { from: lineFrom + at, to: lineFrom + at + flow.name.length };
}

export const BUILTIN_GLOBAL_NAMES: ScriptRule = {
  name: "builtinGlobalNames",
  check(statements, script) {
    const read = scriptReader(statements);
    const end = statements.at(-1)?.to ?? 0;
    const found = new Map<number, Outcome>();
    for (const flow of storyFlows(statements, read)) {
      const { name } = flow;
      if (!script.builtinNames.has(name)) continue;
      const { from, to } = nameRange(flow, read, end);
      if (found.has(from)) continue;
      found.set(from, {
        kind: "diagnostic",
        from,
        to,
        code: BUILTIN_GLOBAL_NAME_CODE,
        severity: DiagnosticSeverity.Error,
        message: diagnosticMarkup(`\`${name}\` is a builtin global, so it cannot also be the name of a scene or function`),
      });
    }
    return [...found.values()];
  },
};
