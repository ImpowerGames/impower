import alternators from "../lower/display/alternators.diagnostics.ts";
import displayCalls from "../lower/display/displayCalls.diagnostics.ts";
import lowerExpression from "../lower/expression/lowerExpression.diagnostics.ts";
import lowerFunction from "../lower/expression/lowerFunction.diagnostics.ts";
import choice from "../lower/lowerers/lowerChoice.diagnostics.ts";
import divert from "../lower/lowerers/lowerDivert.diagnostics.ts";
import doneOrFin from "../lower/lowerers/lowerDoneOrFin.diagnostics.ts";
import include from "../lower/lowerers/lowerInclude.diagnostics.ts";
import luauDefine from "../lower/lowerers/lowerLuauDefine.diagnostics.ts";
import luauStatement from "../lower/lowerers/lowerLuauStatement.diagnostics.ts";
import luauUI from "../lower/lowerers/lowerLuauUI.diagnostics.ts";
import run from "../lower/lowerers/lowerRun.diagnostics.ts";
import chooseBlock from "../lower/lowerers/lowerSparkdownChooseBlock.diagnostics.ts";
import conditionalAlternator from "../lower/lowerers/lowerSparkdownConditionalAlternatorBlock.diagnostics.ts";
import sequentialAlternator from "../lower/lowerers/lowerSparkdownSequentialAlternatorBlock.diagnostics.ts";
import variableDefinition from "../lower/lowerers/lowerVariableDefinition.diagnostics.ts";
import functionBindings from "../lower/luau/functionBindings.diagnostics.ts";
import libraryDeprecations from "../lower/luau/libraryDeprecations.diagnostics.ts";
import lineContinuation from "../lower/luau/lineContinuation.diagnostics.ts";
import slotList from "../lower/sparkle/slotList.diagnostics.ts";
import sparkleBody from "../lower/sparkle/sparkleBody.diagnostics.ts";
import sparkleExpressions from "../lower/sparkle/sparkleExpressions.diagnostics.ts";
import blockWrappers from "../lower/weave/blockWrappers.diagnostics.ts";
import diverts from "../lower/weave/diverts.diagnostics.ts";
import { DUPLICATE_NAME_CODE } from "../types/diagnosticTypes";

export const REPEATS_LUAU_CODES: readonly string[] = [
  alternators,
  displayCalls,
  lowerExpression,
  lowerFunction,
  choice,
  divert,
  doneOrFin,
  include,
  luauDefine,
  luauStatement,
  luauUI,
  run,
  chooseBlock,
  conditionalAlternator,
  sequentialAlternator,
  variableDefinition,
  functionBindings,
  libraryDeprecations,
  lineContinuation,
  slotList,
  sparkleBody,
  sparkleExpressions,
  blockWrappers,
  diverts,
].flatMap((table) => Object.keys(table));

export const DUPLICATE_NAME_CODES: readonly string[] = [DUPLICATE_NAME_CODE, luauDefine["repeated-property"].code];
