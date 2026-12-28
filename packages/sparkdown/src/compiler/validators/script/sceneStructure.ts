import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { endKeywordOf, flowBlockHolding } from "../../syntax/cstTraversal";
import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import type { NodeView, Outcome, ScriptRule } from "../contracts";
import { validationDiagnostic } from "../syntax/validationOutcome";
import diagnostics from "./sceneStructure.diagnostics.ts";

const blockOf = (header: NodeView): SyntaxNodeLike =>
  header.inTree((syntax) => flowBlockHolding(syntax)!);

const isInScene = (block: SyntaxNodeLike): boolean =>
  flowBlockHolding(block.parent!)?.name === "SceneBlock";

const statementError = (node: NodeView, reported: Reported): Outcome => {
  const text = node.text();
  const indentation = text.length - text.replace(/^[ \t]+/, "").length;
  return validationDiagnostic(reported, node.from + indentation, node.to);
};

export const SCENE_STRUCTURE: ScriptRule = {
  name: "sceneStructure",
  check(statements) {
    const outcomes: Outcome[] = [];
    for (const node of statements) {
      if (node.name === "Scene") {
        if (!endKeywordOf(blockOf(node))) outcomes.push(statementError(node, report(diagnostics["unclosed-scene"])));
      } else if (node.name === "Branch") {
        const block = blockOf(node);
        if (!isInScene(block)) outcomes.push(statementError(node, report(diagnostics["branch-outside-scene"])));
        if (!endKeywordOf(block)) outcomes.push(statementError(node, report(diagnostics["unclosed-branch"])));
      }
    }
    return outcomes;
  },
};
