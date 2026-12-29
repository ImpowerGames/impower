import { closeMatchDataOf, closeMatches, isFileAssetType } from "../../diagnostics/messageFormatting";
import { type ConfigField, defineReadingContext, readDefine } from "../../lower/define/configDefineReading";
import { withoutCasts } from "../../lower/expression/lowerExpression";
import { pathNames } from "../../lower/expression/pathNames";
import { rangeOf } from "../../lower/luau/luauAst";
import { KIND_DEFAULTS } from "../../syntax/amendSyntax";
import { hasTypedValueCheck, OWN_KEYWORD_KINDS } from "../../syntax/defineSyntax";
import { readsLocal } from "../../typecheck/bridge/bodyLocals";
import { DiagnosticSeverity, UNRESOLVED_PATH_CODE } from "../../types/diagnosticTypes";
import type { NodeView, Outcome, ProjectReadView, StatementValidator } from "../contracts";
import { BUILTIN_ENTRY, READ_FIELD } from "../inputTables";
import { REFERENCE_CODES } from "../referenceValidator";
import { isNamedByType, isRecursiveType, knownProperty, readableProperties, takesNewKeys } from "../tables/definitionProperties";
import { isDefined, isDefinitionKind } from "./amendTargets";
import { oneOf } from "./definitionProperties";

const hasUnlistedNames = (read: ProjectReadView, kind: string): boolean =>
  kind === "layer" || isFileAssetType(kind) || isRecursiveType(read, kind);

const isNothing = (read: ProjectReadView, kind: string, name: string | undefined): boolean =>
  name === "none" && read.get(BUILTIN_ENTRY, [kind, KIND_DEFAULTS]);

export const mayBeUnlisted = (read: ProjectReadView, kind: string, name: string): boolean => hasUnlistedNames(read, kind) || isNothing(read, kind, name);

const isCheckedElsewhere = (read: ProjectReadView, [kind, name, ...fields]: readonly string[]): boolean =>
  fields.length === 0 && (hasTypedValueCheck(kind!) || isNothing(read, kind!, name));

interface MissingPath {
  closest: string[];
  isCertain: boolean;
}

function missingPath(read: ProjectReadView, path: readonly string[]): MissingPath | undefined {
  const [kind, name] = path;
  if (!kind || !name) return undefined;
  const closest = (at: number, names: readonly string[]) => closeMatches(path[at]!, names).map((match) => path.with(at, match).join("."));
  if (OWN_KEYWORD_KINDS.has(kind)) {
    if (read.get(READ_FIELD, [path, 1])) return undefined;
    if (path.length > 2) return { closest: [], isCertain: true };
    return isDefined(read, kind, name) ? undefined : { closest: closest(1, read.names(kind)), isCertain: true };
  }
  if (!isDefinitionKind(read, kind) || isCheckedElsewhere(read, path)) return undefined;
  const owned = isDefined(read, kind, name);
  const first = owned ? 2 : 1;
  let isCertain = !hasUnlistedNames(read, kind);
  let amended = false;
  for (let at = first; at < path.length; at += 1) {
    const known = readableProperties(read, kind, owned ? name : KIND_DEFAULTS, path.slice(first, at));
    if (takesNewKeys(known) || known.listed || (amended && !known.described)) isCertain = false;
    const property = knownProperty(known, kind, path[at]!);
    if (!property) {
      if (read.get(READ_FIELD, [path, at])) return undefined;
      if (isNamedByType(known, path[at]!)) return { closest: [], isCertain: false };
      return { closest: closest(at, [...(at === 1 ? read.names(kind) : []), ...known.properties.map(({ key }) => key)]), isCertain };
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
        const expr = withoutCasts(value.expr);
        const path = pathNames(expr)?.map(({ name }) => name) ?? [];
        const missing = missingPath(read, path);
        const { from, to } = rangeOf(expr.location, defineReadingContext(define, text));
        if (!missing || readsLocal(define, text, from)) return [];
        const unresolved = path.join(".");
        const problem = `Cannot find item or path named \`${unresolved}\``;
        const { closest, isCertain } = missing;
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
            supersedes: [UNRESOLVED_PATH_CODE],
            keepsSupersededSeverity: true,
            ...(isCertain ? {} : { onlySuperseding: true as const }),
            suppressedBy: [REFERENCE_CODES.propertyType],
          },
        ];
      };
      return readDefine(define, text).fields.flatMap(check);
    }),
};
