import { closeMatchDataOf, closeMatches, isFileAssetType } from "../../diagnostics/messageFormatting";
import { type ConfigField, readDefine } from "../../lower/define/configDefineReading";
import { pathNames } from "../../lower/expression/lowerExpression";
import { KIND_DEFAULTS } from "../../syntax/amendSyntax";
import { hasTypedValueCheck, OWN_KEYWORD_KINDS } from "../../syntax/defineSyntax";
import { DiagnosticSeverity, UNRESOLVED_PATH_CODE } from "../../types/diagnosticTypes";
import type { NodeView, Outcome, ProjectReadView, StatementValidator } from "../contracts";
import { BUILTIN_ENTRY, READ_FIELD } from "../inputTables";
import { REFERENCE_CODES } from "../referenceValidator";
import { isRecursiveType, knownDefinitionProperties, knownProperty } from "../tables/definitionProperties";
import { isDefined, isDefinitionKind } from "./amendTargets";
import { oneOf } from "./definitionProperties";

const hasUnlistedNames = (read: ProjectReadView, kind: string): boolean =>
  kind === "layer" || OWN_KEYWORD_KINDS.has(kind) || isFileAssetType(kind) || isRecursiveType(read, kind);

const isCheckedElsewhere = (read: ProjectReadView, [kind, name, ...fields]: readonly string[]): boolean =>
  fields.length === 0 && (hasTypedValueCheck(kind!) || (name === "none" && read.get(BUILTIN_ENTRY, [kind!, KIND_DEFAULTS])));

function closestPaths(read: ProjectReadView, path: readonly string[]): string[] | undefined {
  const [kind, name] = path;
  if (!kind || !name || !isDefinitionKind(read, kind) || hasUnlistedNames(read, kind) || isCheckedElsewhere(read, path)) return undefined;
  const owned = isDefined(read, kind, name);
  const first = owned ? 2 : 1;
  let amended = false;
  for (let at = first; at < path.length; at += 1) {
    const known = knownDefinitionProperties(read, kind, owned ? name : KIND_DEFAULTS, path.slice(first, at), true);
    if (known.open || known.listed || (amended && !known.described)) return undefined;
    const property = knownProperty(known, kind, path[at]!);
    if (!property) {
      if (read.get(READ_FIELD, [path, at])) return undefined;
      const names = [...(at === 1 ? read.names(kind) : []), ...known.properties.map(({ key }) => key)];
      return closeMatches(path[at]!, names).map((match) => path.with(at, match).join("."));
    }
    amended ||= property.amended === true;
  }
  return undefined;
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
        const path = pathNames(value.expr)?.map(({ name }) => name) ?? [];
        const closest = closestPaths(read, path);
        if (!closest) return [];
        const { from, to } = value.span;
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
            supersedes: [REFERENCE_CODES.propertyType],
            suppressedBy: [UNRESOLVED_PATH_CODE],
          },
        ];
      };
      return readDefine(define, text).fields.flatMap(check);
    }),
};
