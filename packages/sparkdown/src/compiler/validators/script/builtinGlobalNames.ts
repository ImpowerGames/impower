import { skipComment } from "../../typecheck/bridge/readLuauAst";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import { findWithin } from "../../syntax/declarations";
import { diagnosticMarkup } from "../../diagnostics/compilerDiagnostics";
import type { LoweredFlow, NodeView, Outcome, ScriptFacts, ScriptRule, ScriptStory } from "../contracts";

export const BUILTIN_GLOBAL_NAME_CODE = "builtin-global-name";

const FLOW_KEYWORD = /\b(?:function|branch)\b/g;
const WORD = /\w+/y;
const SPACE = /\s+/y;

function matchAt(pattern: RegExp, text: string, at: number): string | undefined {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0];
}

function wordAfter(text: string, from: number): string | undefined {
  let at = from;
  for (;;) {
    const next = text.startsWith("--", at) ? skipComment(text, at, text.length) : at + (matchAt(SPACE, text, at)?.length ?? 0);
    if (next === at) return matchAt(WORD, text, at);
    at = next;
  }
}

function sceneNames(statements: readonly NodeView[], script: ScriptFacts): LoweredFlow[] {
  return statements.flatMap((statement) => {
    const node = statement.name === "Scene" ? findWithin(statement, "SceneDeclarationName") : undefined;
    const name = node?.text().trim();
    return node && name && script.builtinNames.has(name) ? [{ name, from: node.from, to: node.from + name.length }] : [];
  });
}

function statementsNamingFlows(statements: readonly NodeView[], script: ScriptFacts, story: ScriptStory): Set<number> {
  const found = new Set<number>();
  const text = story.read(0, statements.at(-1)?.to ?? 0);
  let at = 0;
  for (const match of text.matchAll(FLOW_KEYWORD)) {
    const name = wordAfter(text, match.index + match[0].length);
    if (!name || !script.builtinNames.has(name)) continue;
    while (at < statements.length && statements[at]!.to <= match.index) at += 1;
    const statement = statements[at];
    if (statement && statement.from <= match.index) found.add(statement.from);
  }
  return found;
}

export const BUILTIN_GLOBAL_NAMES: ScriptRule = {
  name: "builtinGlobalNames",
  check(statements, script, story) {
    const flows = [...statementsNamingFlows(statements, script, story)]
      .flatMap((from) => story.flowsAt(from))
      .filter(({ name }) => script.builtinNames.has(name));
    const reported = new Set<string>();
    return [...sceneNames(statements, script), ...flows].flatMap(({ name, from, to }): Outcome[] => {
      const key = `${from}:${name}`;
      if (reported.has(key)) return [];
      reported.add(key);
      return [
        {
          kind: "diagnostic",
          from,
          to,
          code: BUILTIN_GLOBAL_NAME_CODE,
          severity: DiagnosticSeverity.Error,
          message: diagnosticMarkup(`\`${name}\` is a builtin global, so it cannot also be the name of a scene or function`),
        },
      ];
    });
  },
};
