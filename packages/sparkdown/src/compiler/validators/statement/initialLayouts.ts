import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type ConfigField, configDefineFields, readDefine } from "../../lower/define/configDefineReading";
import { defineHeader, defineWrittenKindNode } from "../../syntax/defineSyntax";
import { AstExprConstantString } from "../../typecheck/luau/Ast";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import type { NodeView, Outcome, StatementValidator } from "../contracts";
import { LAYOUT_SCREEN, LAYOUTS_LISTING } from "../tables/slotLists";

export const INITIAL_LAYOUT_CODE = "initial-layout";

const SETTING = "layouts_initial";

const SETTING_OWNER = ["config", "ui"];

interface WrittenName {
  name: string;
  from: number;
  to: number;
}

const ownerPathOf = (define: NodeView): readonly string[] => {
  const name = getDescendent("LuauDefineName", defineHeader(define) ?? define)?.text().trim();
  const kind = defineWrittenKindNode(define)?.text().trim();
  return [kind, name].filter((part) => part !== undefined);
};

const namesIn = (fields: readonly ConfigField[]): WrittenName[] =>
  fields.flatMap((field) =>
    field.kind !== "pending" && field.value.kind === "scalar" && field.value.expr instanceof AstExprConstantString
      ? [{ name: field.value.expr.value, from: field.value.span.from, to: field.value.span.to }]
      : [],
  );

export const INITIAL_LAYOUTS: StatementValidator<NodeView> = {
  name: "initial-layouts",
  items: { nodes: ["LuauDefine"] },
  check(node, read) {
    const owner = ownerPathOf(node);
    if (owner[0] !== SETTING_OWNER[0]) return [];
    return node.inTree((define, text) => {
      const base = node.from - define.from;
      return configDefineFields(readDefine(define, text).fields, (key) => key === SETTING)
        .filter(({ path }) => [...owner, ...path].join(".") === SETTING_OWNER.join("."))
        .flatMap(({ field: { value } }) => (value.kind === "table" ? namesIn(value.fields) : []))
        .flatMap(({ name, from, to }): Outcome[] => {
          const [outer] = read.get(LAYOUTS_LISTING, name);
          return outer && !read.get(LAYOUT_SCREEN, name)
            ? [
                {
                  kind: "diagnostic",
                  from: base + from,
                  to: base + to,
                  code: INITIAL_LAYOUT_CODE,
                  severity: DiagnosticSeverity.Warning,
                  message: {
                    kind: "markdown",
                    value: `\`${name}\` shows inside \`${outer}\`: \`layouts_initial\` names layouts that open on their own`,
                  },
                },
              ]
            : [];
        });
    });
  },
};
