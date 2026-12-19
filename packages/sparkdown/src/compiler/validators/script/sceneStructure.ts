import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import { diagnosticMarkup } from "../../diagnostics/compilerDiagnostics";
import type { NodeView, Outcome, ScriptRule } from "../contracts";

export const UNCLOSED_SCENE_CODE = "unclosed-scene";
export const UNCLOSED_BRANCH_CODE = "unclosed-branch";
export const BRANCH_OUTSIDE_SCENE_CODE = "branch-outside-scene";

const UNCLOSED_SCENE =
  "Scene is missing its closing `end` keyword. Every `scene` block must be terminated by an explicit `end` at the same indentation as the `scene` keyword.";
const UNCLOSED_BRANCH =
  "Branch is missing its closing `end` keyword. Every `branch` block must be terminated by an explicit `end` at the same indentation as the `branch` keyword.";
const BRANCH_OUTSIDE_SCENE =
  "Branches are only allowed inside a `scene` block. Move this branch inside an enclosing `scene ... end`, or change it to a scene.";

const opens = (node: NodeView) => node.name === "Scene" || node.name === "Branch";

function findsMatchingEnd(statements: readonly NodeView[], at: number): boolean {
  let depth = 1;
  for (let i = at + 1; i < statements.length; i++) {
    const node = statements[i]!;
    if (opens(node)) depth += 1;
    else if (node.name === "LuauEndKeyword" && --depth === 0) return true;
  }
  return false;
}

function isInsideScene(statements: readonly NodeView[], at: number): boolean {
  let pendingEnds = 0;
  for (let i = at - 1; i >= 0; i--) {
    const node = statements[i]!;
    if (node.name === "LuauEndKeyword") {
      pendingEnds += 1;
    } else if (opens(node)) {
      if (pendingEnds === 0) return node.name === "Scene";
      pendingEnds -= 1;
    }
  }
  return false;
}

const statementError = (node: NodeView, code: string, message: string): Outcome => {
  const text = node.text();
  const indentation = text.length - text.replace(/^[ \t]+/, "").length;
  return {
    kind: "diagnostic",
    from: node.from + indentation,
    to: node.to,
    code,
    severity: DiagnosticSeverity.Error,
    message: diagnosticMarkup(message),
  };
};

export const SCENE_STRUCTURE: ScriptRule = {
  name: "sceneStructure",
  check(statements) {
    const outcomes: Outcome[] = [];
    statements.forEach((node, at) => {
      if (node.name === "Scene") {
        if (!findsMatchingEnd(statements, at)) outcomes.push(statementError(node, UNCLOSED_SCENE_CODE, UNCLOSED_SCENE));
      } else if (node.name === "Branch") {
        if (!isInsideScene(statements, at)) outcomes.push(statementError(node, BRANCH_OUTSIDE_SCENE_CODE, BRANCH_OUTSIDE_SCENE));
        if (!findsMatchingEnd(statements, at)) outcomes.push(statementError(node, UNCLOSED_BRANCH_CODE, UNCLOSED_BRANCH));
      }
    });
    return outcomes;
  },
};
