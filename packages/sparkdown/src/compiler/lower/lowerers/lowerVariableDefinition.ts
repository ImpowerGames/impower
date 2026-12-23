import { STORE_VARARGS_CODE } from "../../types/diagnosticTypes";
import { ErrorType } from "../../types/Error";
import { ConstantDeclaration } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Declaration/ConstantDeclaration";
import { MultiVariableAssignment } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/MultiVariableAssignment";
import { NullExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/NullExpression";
import { VariableAssignment } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import {
  AstExprCall,
  AstExprVarargs,
  AstStatLocal,
  AstStatSparkdownStore,
} from "../../typecheck/luau/Ast";
import type { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { SingleValueExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/SingleValueExpression";
import type { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import { ERROR_NAME } from "../../typecheck/bridge/luauReadTypes";
import type { CompiledBlock } from "../types";
import type { LowerContext } from "../context";
import {
  astIdentifier,
  callsNoMethod,
  lowerExpression,
  type PathName,
} from "../expression/lowerExpression";
import { offsetAt, rangeOf } from "../luau/luauAst";
import { rootDeclarationSlot } from "../luau/functionBindings";
import { publishesConst, reportMissingConstInitializer } from "../luau/publishesConst";
import { statementSource } from "../weave/debugMetadata";
import { validateDefineTypeShadow } from "../validation/validateDefineStructure";
import { wrapInWeave } from "../weave/blockWrappers";
import type { StatementSite } from "./lowerLuauStatement";

function lowerConstDeclaration(
  stat: AstStatLocal | AstStatSparkdownStore,
  targets: readonly PathName[],
  lastIdentifier: Identifier,
  expressions: Expression[],
  ctx: LowerContext,
): CompiledBlock {
  const range = rangeOf(stat.location, ctx);
  if (targets.length > 1 || expressions.length > 1) {
    ctx.diagnostics?.push({
      message: "A `const` takes one name and one value",
      severity: ErrorType.Error,
      source: statementSource(range, ctx),
    });
  } else if (expressions.length === 0 && stat.equalsSignLocation === undefined) {
    ctx.diagnostics?.push({
      message: "Missing initializer in const declaration",
      severity: ErrorType.Error,
      source: statementSource(range, ctx),
    });
  }
  if (targets.length !== 1 || expressions.length !== 1 || targets[0]!.name === ERROR_NAME) return {};
  return wrapInWeave([new ConstantDeclaration(lastIdentifier, expressions[0]!)]);
}

function lowerMultiTargetDefinition(
  stat: AstStatLocal | AstStatSparkdownStore,
  scope: "store" | "local",
  targets: readonly PathName[],
  targetIdentifiers: Identifier[],
  expressions: Expression[],
  ctx: LowerContext,
): CompiledBlock {
  const last = stat.values[stat.values.length - 1];
  if (
    scope === "store" &&
    stat.values.length < targets.length &&
    last instanceof AstExprVarargs
  ) {
    ctx.diagnostics?.push({
      message:
        "A `store` is set when the story starts, outside any function, where `...` has no values: give each name its own value, or call a function that returns them",
      code: STORE_VARARGS_CODE,
      severity: ErrorType.Error,
      source: statementSource(rangeOf(stat.location, ctx), ctx),
    });
  }
  if (scope === "local") {
    const multiExprs =
      expressions.length === 0 ? [new NullExpression()] : expressions;
    const multi = new MultiVariableAssignment(targetIdentifiers, multiExprs, true);
    markRootDeclarations(multi.targetAssignments, targets, ctx);
    return wrapInWeave([multi]);
  }
  const assignments = targetIdentifiers.map(
    (identifier, i) =>
      new VariableAssignment({
        variableIdentifier: identifier,
        assignedExpression: expressions[i] ?? new NullExpression(),
        isGlobalDeclaration: true,
      }),
  );
  if (
    stat.values.length < targets.length &&
    last instanceof AstExprCall &&
    expressions.length === stat.values.length
  ) {
    assignments[stat.values.length - 1]!.spreadTo = assignments.slice(
      stat.values.length,
    );
  }
  for (const assignment of assignments) {
    assignment.statementGlobals = assignments;
  }
  assignments[assignments.length - 1]!.Discard(expressions.slice(targets.length));
  const declared = assignments.filter((_, i) => targets[i]!.name !== ERROR_NAME);
  const declaredSet = new Set(declared);
  for (const assignment of declared) {
    assignment.spreadTo = assignment.spreadTo.filter((a) => declaredSet.has(a));
  }
  return wrapInWeave(declared);
}

export function lowerVariableDefinition(
  stat: AstStatLocal | AstStatSparkdownStore,
  site: StatementSite,
  ctx: LowerContext,
): CompiledBlock {
  const scope =
    stat instanceof AstStatSparkdownStore
      ? "store"
      : stat.isConst && publishesConst(ctx)
        ? "const"
        : "local";
  if (stat instanceof AstStatLocal) reportMissingConstInitializer(stat, site.node, ctx);
  const targets: PathName[] = stat.vars.map((v) => ({
    name: v.name,
    location: v.location,
  }));
  if (targets.length === 0) return {};

  if (scope !== "local") {
    for (const t of targets) {
      validateDefineTypeShadow(t.name, rangeOf(t.location, ctx), ctx);
      for (const frame of ctx.siblingSubFlowNamesStack ?? []) {
        frame.delete(t.name);
      }
    }
  }

  const expressions = stat.values.flatMap((value) => {
    const expr = lowerExpression(value, site.source, ctx);
    if (!expr) return [];
    return [callsNoMethod(value) ? new SingleValueExpression(expr) : expr];
  });
  const targetIdentifiers = targets.map((t) => astIdentifier(t, ctx));
  const lastIdentifier = targetIdentifiers[targetIdentifiers.length - 1]!;

  if (scope === "const") {
    return lowerConstDeclaration(stat, targets, lastIdentifier, expressions, ctx);
  }
  if (targets.length > 1) {
    return lowerMultiTargetDefinition(
      stat,
      scope,
      targets,
      targetIdentifiers,
      expressions,
      ctx,
    );
  }
  if (scope === "store" && targets[0]!.name === ERROR_NAME) return {};
  if (scope === "local" && expressions.length > 1) {
    const multi = new MultiVariableAssignment([lastIdentifier], expressions, true);
    markRootDeclarations(multi.targetAssignments, [targets[targets.length - 1]!], ctx);
    return wrapInWeave([multi]);
  }
  const isTemp = scope === "local";
  const va = new VariableAssignment({
    variableIdentifier: lastIdentifier,
    assignedExpression: expressions[0] ?? new NullExpression(),
    isGlobalDeclaration: scope === "store",
    isTemporaryNewDeclaration: isTemp,
  });
  if (scope === "store") va.Discard(expressions.slice(1));
  if (isTemp) markRootDeclarations([va], [targets[targets.length - 1]!], ctx);
  return wrapInWeave([va]);
}

function markRootDeclarations(
  assignments: readonly VariableAssignment[],
  targets: readonly PathName[],
  ctx: LowerContext,
): void {
  assignments.forEach((assignment, i) => {
    const target = targets[i];
    if (!target || target.name === ERROR_NAME || !assignment.isNewTemporaryDeclaration) return;
    assignment.rootSlot = rootDeclarationSlot(target.name, offsetAt(target.location.begin, ctx), ctx);
  });
}
