import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import type { SyntaxNode } from "@lezer/common";
import { closeMatchDataOf, closeMatches, isFileAssetType } from "../../diagnostics/messageFormatting";
import { type ConfigField, defineReadingContext, readDefine } from "../../lower/define/configDefineReading";
import { pathNames, withoutCasts } from "../../lower/expression/lowerExpression";
import { rangeOf, topOf } from "../../lower/luau/luauAst";
import { KIND_DEFAULTS } from "../../syntax/amendSyntax";
import { hasTypedValueCheck, OWN_KEYWORD_KINDS } from "../../syntax/defineSyntax";
import { LocalBindings } from "../../syntax/localBinding";
import { bodyDeclarationsOf } from "../../typecheck/bridge/bodyLocals";
import { DiagnosticSeverity, UNRESOLVED_PATH_CODE } from "../../types/diagnosticTypes";
import type { NodeView, Outcome, ProjectReadView, StatementValidator } from "../contracts";
import { BUILTIN_ENTRY, READ_FIELD } from "../inputTables";
import { REFERENCE_CODES } from "../referenceValidator";
import { isRecursiveType, knownDefinitionProperties, knownProperty } from "../tables/definitionProperties";
import { isDefined, isDefinitionKind } from "./amendTargets";
import { oneOf } from "./definitionProperties";

const hasUnlistedNames = (read: ProjectReadView, kind: string): boolean =>
  kind === "layer" || isFileAssetType(kind) || isRecursiveType(read, kind);

const isCheckedElsewhere = (read: ProjectReadView, [kind, name, ...fields]: readonly string[]): boolean =>
  fields.length === 0 && (hasTypedValueCheck(kind!) || (name === "none" && read.get(BUILTIN_ENTRY, [kind!, KIND_DEFAULTS])));

function closestPaths(read: ProjectReadView, path: readonly string[]): string[] | undefined {
  const [kind, name] = path;
  if (!kind || !name) return undefined;
  const closest = (at: number, names: readonly string[]) => closeMatches(path[at]!, names).map((match) => path.with(at, match).join("."));
  if (OWN_KEYWORD_KINDS.has(kind)) {
    if (read.get(READ_FIELD, [path, 1])) return undefined;
    if (path.length > 2) return [];
    return isDefined(read, kind, name) ? undefined : closest(1, read.names(kind));
  }
  if (!isDefinitionKind(read, kind) || hasUnlistedNames(read, kind) || isCheckedElsewhere(read, path)) return undefined;
  const owned = isDefined(read, kind, name);
  const first = owned ? 2 : 1;
  let amended = false;
  for (let at = first; at < path.length; at += 1) {
    const known = knownDefinitionProperties(read, kind, owned ? name : KIND_DEFAULTS, path.slice(first, at), true);
    if (known.open || known.listed || (amended && !known.described)) return undefined;
    const property = knownProperty(known, kind, path[at]!);
    if (!property) {
      if (read.get(READ_FIELD, [path, at])) return undefined;
      return closest(at, [...(at === 1 ? read.names(kind) : []), ...known.properties.map(({ key }) => key)]);
    }
    amended ||= property.amended === true;
  }
  return undefined;
}

function readsLocal(define: SyntaxNodeLike, text: (from: number, to: number) => string, at: number): boolean {
  const { tree } = topOf(define) as Partial<SyntaxNode>;
  return !!tree && new LocalBindings(tree, text, bodyDeclarationsOf(tree, () => text(0, tree.length))).bindingOf(at) !== null;
}

export const DEFINITION_VALUES: StatementValidator<NodeView> = {
  name: "definition-values",
  items: { nodes: ["LuauDefine"] },
  check: (node, read) =>
    node.inTree((define, text) => {
      const check = (field: ConfigField): Outcome[] => {
        if (field.kind === "pending") return [];
        const { value } = field;
        if (value.kind === "table") return value.fields.flatMap(check);
        const expr = withoutCasts(value.expr);
        const path = pathNames(expr)?.map(({ name }) => name) ?? [];
        const closest = closestPaths(read, path);
        const { from, to } = rangeOf(expr.location, defineReadingContext(define, text));
        if (!closest || readsLocal(define, text, from)) return [];
        const unresolved = path.join(".");
        const problem = `Cannot find item or path named \`${unresolved}\``;
        const [match, ...others] = closest;
        return [
          {
            kind: "diagnostic",
            from: from - define.from + node.from,
            to: to - define.from + node.from,
            code: UNRESOLVED_PATH_CODE,
            severity: DiagnosticSeverity.Warning,
            message: match ? `${problem}. Did you mean ${oneOf(closest)}?` : problem,
            data: { unresolved, ...(match ? closeMatchDataOf(text(from, to), match, others) : {}) },
            suppressedBy: [UNRESOLVED_PATH_CODE, REFERENCE_CODES.propertyType],
          },
        ];
      };
      return readDefine(define, text).fields.flatMap(check);
    }),
};
