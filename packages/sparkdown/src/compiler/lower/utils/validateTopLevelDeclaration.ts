import type { SyntaxNode } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { ErrorType } from "../../../runtime/Error";
import type { InkDiagnostic } from "../../classes/annotators/CompilationAnnotator";
import type { SparkdownNodeName } from "../../types/SparkdownNodeName";
import { configDefineKind, defineKindNode } from "../../utils/defineParts";
import type { LowerContext } from "../context";
import { makeSource } from "./validateDefineStructure";

const TOP_LEVEL_DECLARATIONS: Readonly<
  Partial<Record<SparkdownNodeName, { keyword: string; node: SparkdownNodeName }>>
> = {
  LuauLayout: { keyword: "layout", node: "LuauLayoutKeyword" },
  LuauComponent: { keyword: "component", node: "LuauComponentKeyword" },
  LuauStyle: { keyword: "style", node: "LuauStyleKeyword" },
  LuauScreen: { keyword: "screen", node: "LuauScreenKeyword" },
  LuauAnimation: { keyword: "animation", node: "LuauAnimationKeyword" },
  LuauTheme: { keyword: "theme", node: "LuauThemeKeyword" },
  LuauFraming: { keyword: "framing", node: "LuauFramingKeyword" },
  LuauStream: { keyword: "stream", node: "LuauStreamKeyword" },
};

const FUNCTIONS = new Set(["LuauFunctionDefinition", "LuauMethodDefinition"]);

function misplacedDeclaration(
  node: SyntaxNode,
  ctx: LowerContext,
): { keyword: string; at: { from: number; to: number } } | undefined {
  if (node.name === "LuauDefine") {
    const kind = configDefineKind(node, (from, to) => ctx.read(from, to));
    return kind ? { keyword: kind, at: defineKindNode(node) ?? node } : undefined;
  }
  const declaration = TOP_LEVEL_DECLARATIONS[node.name as SparkdownNodeName];
  if (!declaration) return undefined;
  return { keyword: declaration.keyword, at: getDescendent(declaration.node, node) ?? node };
}

export function validateTopLevelDeclaration(
  node: SyntaxNode,
  ctx: LowerContext,
): InkDiagnostic | undefined {
  if (node.name !== "LuauDefine" && !TOP_LEVEL_DECLARATIONS[node.name as SparkdownNodeName]) {
    return undefined;
  }
  let inFunction = false;
  for (let n = node.parent; n; n = n.parent) {
    if (FUNCTIONS.has(n.name)) {
      inFunction = true;
      break;
    }
  }
  if (!inFunction) return undefined;
  const declaration = misplacedDeclaration(node, ctx);
  if (!declaration) return undefined;
  return {
    message: `'${declaration.keyword}' is a top-level declaration and cannot be written inside a function`,
    severity: ErrorType.Error,
    source: makeSource(declaration.at.from, declaration.at.to, ctx),
  };
}
