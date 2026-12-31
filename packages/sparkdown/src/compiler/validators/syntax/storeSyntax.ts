import propertyDiagnostics from "../../lower/define/defineProperties.diagnostics.ts";
import scalarDiagnostics from "../../lower/define/defineScalars.diagnostics.ts";
import configBodyDiagnostics from "../../lower/define/configDefineBody.diagnostics.ts";
import configEvalDiagnostics from "../../lower/define/configDefineEval.diagnostics.ts";
import repeatedFieldDiagnostics from "../../lower/define/repeatedFields.diagnostics.ts";
import structDiagnostics from "../../lower/define/structSource.diagnostics.ts";
import elementDiagnostics from "../../lower/validation/validateBlockEnds.diagnostics.ts";
import configDefineDiagnostics from "../../lower/validation/validateConfigDefineBody.diagnostics.ts";
import defineDiagnostics from "../../lower/validation/validateDefineStructure.diagnostics.ts";
import layoutDiagnostics from "../../lower/validation/validateSparkleStructure.diagnostics.ts";
import textEffectDiagnostics from "../../lower/validation/validateTextEffectBody.diagnostics.ts";
import { storyDeclarationErrors } from "../../typecheck/bridge/storeReading";
import { REPEATS_LUAU_CODES } from "../../diagnostics/loweringCodes";
import { DUPLICATE_NAME_CODE, LOWERING_CODE, SYNTAX_ERROR_CODE, VALIDATION_CODE } from "../../types/diagnosticTypes";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import { VARIABLE_DEFINITION_NAMES } from "../../syntax/declarations";
import literalDiagnostics from "../../syntax/literals.diagnostics.ts";
import parentDiagnostics from "../../syntax/parentClause.diagnostics.ts";
import { UNCLOSED_BLOCK_CODES } from "../../syntax/storyBlocks";
import fieldDiagnostics from "../../syntax/unassignedFields.diagnostics.ts";
import unreadDiagnostics from "../../syntax/unreadSyntax.diagnostics.ts";
import type { LocalSyntaxRule } from "../contracts";
import directiveDiagnostics from "./directiveSyntax.diagnostics.ts";
import selectorDiagnostics from "./selectorSyntax.diagnostics.ts";
import sparkleDiagnostics from "./sparkleSyntax.diagnostics.ts";
import storyTextDiagnostics from "./storyTextSyntax.diagnostics.ts";

const REPORTS_THE_SAME: readonly string[] = [
  DUPLICATE_NAME_CODE,
  LOWERING_CODE,
  SYNTAX_ERROR_CODE,
  VALIDATION_CODE,
  ...REPEATS_LUAU_CODES,
  ...UNCLOSED_BLOCK_CODES,
  ...[
    configBodyDiagnostics,
    configDefineDiagnostics,
    configEvalDiagnostics,
    defineDiagnostics,
    directiveDiagnostics,
    elementDiagnostics,
    fieldDiagnostics,
    layoutDiagnostics,
    literalDiagnostics,
    parentDiagnostics,
    propertyDiagnostics,
    repeatedFieldDiagnostics,
    scalarDiagnostics,
    selectorDiagnostics,
    sparkleDiagnostics,
    storyTextDiagnostics,
    structDiagnostics,
    textEffectDiagnostics,
    unreadDiagnostics,
  ].flatMap((table) => Object.keys(table)),
];

export const STORE_SYNTAX: LocalSyntaxRule = {
  name: "storeSyntax",
  nodes: [...VARIABLE_DEFINITION_NAMES],
  check(_node, _script, place) {
    const node = place.node();
    let statement = node;
    while (statement.parent) statement = statement.parent;
    const at = ({ from, to }: { from: number; to: number }) => ({ from: from - statement.from, to: to - statement.from });
    const { read, errors } = storyDeclarationErrors(node, place.documentText(), place.luauCache);
    return errors.map((error) => ({
      kind: "diagnostic",
      ...at(error),
      code: SYNTAX_ERROR_CODE,
      severity: DiagnosticSeverity.Error,
      message: error.message,
      suppressedBy: error.ofString ? [] : REPORTS_THE_SAME,
      suppressedAt: { within: at(read), spans: error.about.map(at), sameWords: error.sameFault.map(at) },
    }));
  },
};
