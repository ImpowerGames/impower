import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { findWithin } from "../../utils/declarationOnly";
import { diagnosticMarkup } from "../../utils/diagnosticMarkup";
import type { LoweredFlow, NodeView, Outcome, ScriptFacts, ScriptRule } from "../contracts";
import { scriptReader } from "../viewReader";

export const BUILTIN_GLOBAL_NAME_CODE = "builtin-global-name";

const FLOW_NAME = /\b(?:function|branch)\b(?:\s|--\[(=*)\[[^]*?\]\1\]|--.*)*(\w+)/g;

function sceneNames(statements: readonly NodeView[], script: ScriptFacts): LoweredFlow[] {
  return statements.flatMap((statement) => {
    const node = statement.name === "Scene" ? findWithin(statement, "SceneDeclarationName") : undefined;
    const name = node?.text().trim();
    return node && name && script.builtinNames.has(name) ? [{ name, from: node.from, to: node.from + name.length }] : [];
  });
}

function statementsNamingFlows(statements: readonly NodeView[], script: ScriptFacts): Set<number> {
  const found = new Set<number>();
  const text = scriptReader(statements)(0, statements.at(-1)?.to ?? 0);
  let at = 0;
  for (const match of text.matchAll(FLOW_NAME)) {
    if (!script.builtinNames.has(match[2]!)) continue;
    while (at < statements.length && statements[at]!.to <= match.index) at += 1;
    const statement = statements[at];
    if (statement && statement.from <= match.index) found.add(statement.from);
  }
  return found;
}

export const BUILTIN_GLOBAL_NAMES: ScriptRule = {
  name: "builtinGlobalNames",
  check(statements, script, story) {
    const flows = [...statementsNamingFlows(statements, script)]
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
