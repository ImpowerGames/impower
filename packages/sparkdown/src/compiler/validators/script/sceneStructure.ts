import type { SyntaxNode } from "@lezer/common";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { endKeywordOf, flowBlockHolding } from "../../syntax/cstTraversal";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import { diagnosticMarkup } from "../../diagnostics/compilerDiagnostics";
import { holdsOpenKeywordLine } from "../syntax/keywordLineReading";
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

const blockOf = (header: NodeView): SyntaxNodeLike =>
  header.inTree((syntax) => flowBlockHolding(syntax)!);

const isUnclosed = (header: NodeView): boolean =>
  header.inTree((syntax, read) => {
    const block = flowBlockHolding(syntax)!;
    return !endKeywordOf(block) && !holdsOpenKeywordLine(block as SyntaxNode, read);
  });

const isInScene = (block: SyntaxNodeLike): boolean =>
  flowBlockHolding(block.parent!)?.name === "SceneBlock";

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
    for (const node of statements) {
      if (node.name === "Scene") {
        if (isUnclosed(node)) outcomes.push(statementError(node, UNCLOSED_SCENE_CODE, UNCLOSED_SCENE));
      } else if (node.name === "Branch") {
        const block = blockOf(node);
        if (!isInScene(block)) outcomes.push(statementError(node, BRANCH_OUTSIDE_SCENE_CODE, BRANCH_OUTSIDE_SCENE));
        if (isUnclosed(node)) outcomes.push(statementError(node, UNCLOSED_BRANCH_CODE, UNCLOSED_BRANCH));
      }
    }
    return outcomes;
  },
};
