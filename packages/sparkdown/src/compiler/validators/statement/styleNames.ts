import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { amendKeywordNode } from "../../syntax/amendSyntax";
import { defineHeader, defineParentNode, defineWrittenKindNode } from "../../syntax/defineSyntax";
import { takesStyle } from "../../syntax/uniqueNames";
import type { GroupOutcome, GroupValidator, NodeView, ProjectReadView, StatementValidator } from "../contracts";
import { BUILTIN_ENTRY, DEFINITION_LAYERS } from "../inputTables";
import { validationDiagnostic } from "../syntax/validationOutcome";
import { NAME_KINDS } from "../tables/nameKinds";
import { PART_HOLDERS, type PartHolder } from "../tables/partHolders";
import diagnostics from "./styleNames.diagnostics.ts";

export const PART_STYLE_CODES: ReadonlySet<string> = new Set(Object.keys(diagnostics));

const UNKNOWN_AMEND_TARGETS = ["amend-target", "amend-target-with-match"] as const;

export interface StyleUse {
  use: "defined" | "amended" | "parent";
  from: number;
  to: number;
}

export const STYLE_USES: StatementValidator<NodeView, StyleUse> = {
  name: "style-uses",
  items: { nodes: ["LuauDefine"] },
  check(node, _read, emit) {
    if (node.parent || defineWrittenKindNode(node)?.text().trim() !== "style") return [];
    const nameNode = getDescendent("LuauDefineName", defineHeader(node) ?? node);
    const parentNode = defineParentNode(node);
    if (nameNode) emit(nameNode.text().trim(), { use: amendKeywordNode(node) ? "amended" : "defined", from: nameNode.from, to: nameNode.to });
    if (parentNode) emit(parentNode.text().trim(), { use: "parent", from: parentNode.from, to: parentNode.to });
    return [];
  },
};

function partReport(name: string, holders: readonly PartHolder[], read: ProjectReadView): Reported {
  const [first] = holders;
  if (!first) return report(diagnostics["part-style-without-owner"], { name });
  const nesting = holders.filter(({ outer }) => !outer);
  const owner = nesting[0]?.name;
  if (owner === undefined) return report(diagnostics["part-style-of-outer-element"], { name, owner: first.name });
  const styled = read.get(BUILTIN_ENTRY, ["style", owner]) || read.get(DEFINITION_LAYERS, ["style", owner])?.project;
  const values = { name, owner, mode: styled ? "override" : "define" };
  return nesting.length > 1
    ? report(diagnostics["part-style-of-several"], { ...values, owners: nesting.map((holder) => holder.name) })
    : report(diagnostics["part-style"], { ...values, kind: nesting[0]!.kind });
}

export const PART_STYLES: GroupValidator<StyleUse> = {
  name: "part-styles",
  facts: STYLE_USES,
  suppresses: UNKNOWN_AMEND_TARGETS,
  check(name, facts, read) {
    if (facts.some(({ use }) => use === "parent")) return [];
    const kinds = read.get(NAME_KINDS, name);
    if (takesStyle(name, (kind) => kinds.includes(kind))) return [];
    const holders = read.get(PART_HOLDERS, name);
    const known = holders.length > 0 || facts.some(({ use }) => use === "defined");
    return facts.flatMap(({ use, from, to }, fact): GroupOutcome[] => {
      if (use === "amended" && !known) return [];
      const reported = { ...validationDiagnostic(partReport(name, holders, read), from, to), fact };
      return use === "amended" ? [reported, ...UNKNOWN_AMEND_TARGETS.map((code): GroupOutcome => ({ kind: "suppress", from, to, code, fact }))] : [reported];
    });
  },
};
