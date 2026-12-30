import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { blockIsClosed, blockOpenBrace } from "../../syntax/braceBlocks";
import { findChildByName } from "../../syntax/cstTraversal";
import { lineTextSpan } from "../../syntax/luauTreeHelpers";
import unreadDiagnostics from "../../syntax/unreadSyntax.diagnostics.ts";
import type { InkDiagnostic } from "../../types/diagnosticTypes";
import type { LowerContext } from "../context";
import { sparkleBlockHasElement } from "../sparkle/sparkleBlockEntries";
import { joinSparkleContinuations } from "../sparkle/sparkleContinuations";
import { makeSource } from "../weave/debugMetadata";
import diagnostics from "./validateSparkleStructure.diagnostics.ts";

const UNCLOSED_CONTROLS: Readonly<Record<string, Reported>> = {
  LuauSparkleBlockIf: report(diagnostics["unclosed-layout-control"], { keyword: "if" }),
  LuauSparkleBlockFor: report(diagnostics["unclosed-layout-loop"]),
  LuauSparkleBlockMatch: report(diagnostics["unclosed-layout-control"], { keyword: "match" }),
};

function controlEnd(node: SyntaxNode): SyntaxNode | null {
  switch (node.name) {
    case "LuauSparkleBlockIf":
      return findChildByName(node, "LuauSparkleBlockIf_end");
    case "LuauSparkleBlockFor":
      return findChildByName(node, "LuauSparkleBlockFor_end");
    case "LuauSparkleBlockMatch":
      return findChildByName(node, "LuauSparkleBlockMatch_end");
    default:
      return null;
  }
}

export function validateSparkleBlocks(
  contentNode: SyntaxNode | null,
  ctx: LowerContext,
): InkDiagnostic[] {
  const found: InkDiagnostic[] = [];
  if (!contentNode) return found;
  const push = (reported: Reported, from: number, to: number) => {
    found.push({ report: reported, source: makeSource(from, to, ctx) });
  };
  const joins = joinSparkleContinuations(contentNode);
  for (const stray of joins.stray) {
    const line = lineTextSpan(stray.from, stray.to, ctx);
    if (line) push(report(diagnostics["stray-element-line"]), line.from, line.to);
  }
  const walk = (node: SyntaxNode) => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.name === "LuauSparkleElementBlock" || child.name === "LuauSparkleSlotList") {
        const open = blockOpenBrace(child);
        const from = open?.from ?? child.from;
        const to = open?.to ?? child.from + 1;
        if (!sparkleBlockHasElement(child) && !joins.joined.has(child.from)) {
          push(report(unreadDiagnostics["invalid-syntax"]), from, to);
        } else if (!blockIsClosed(child)) {
          push(report(diagnostics["unclosed-layout-block"]), from, to);
        }
      } else {
        const unclosed = UNCLOSED_CONTROLS[child.name];
        const end = unclosed ? controlEnd(child) : null;
        if (unclosed && (!end || !getDescendent("LuauEndKeyword", end))) {
          const line = lineTextSpan(child.from, child.to, ctx);
          if (line) push(unclosed, line.from, line.to);
        }
      }
      walk(child);
    }
  };
  walk(contentNode);
  return found;
}
