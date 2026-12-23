import { ClosestFlowBase } from "../inkjs/compiler/Parser/ParsedHierarchy/Flow/ClosestFlowBase";
import { FlowBase } from "../inkjs/compiler/Parser/ParsedHierarchy/Flow/FlowBase";
import { Choice } from "../inkjs/compiler/Parser/ParsedHierarchy/Choice";
import { ConstantDeclaration } from "../inkjs/compiler/Parser/ParsedHierarchy/Declaration/ConstantDeclaration";
import { ExternalDeclaration } from "../inkjs/compiler/Parser/ParsedHierarchy/Declaration/ExternalDeclaration";
import { Divert } from "../inkjs/compiler/Parser/ParsedHierarchy/Divert/Divert";
import { DivertTarget } from "../inkjs/compiler/Parser/ParsedHierarchy/Divert/DivertTarget";
import { Gather } from "../inkjs/compiler/Parser/ParsedHierarchy/Gather/Gather";
import { MultiReturnType } from "../inkjs/compiler/Parser/ParsedHierarchy/MultiReturnType";
import type { ParsedObject } from "../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { ReturnType } from "../inkjs/compiler/Parser/ParsedHierarchy/ReturnType";
import {
  detachedGlobalsTableWrites,
  globalsTableWrite,
} from "../inkjs/compiler/Parser/ParsedHierarchy/Story";
import { StructDefinition } from "../inkjs/compiler/Parser/ParsedHierarchy/Struct/StructDefinition";
import { VariableAssignment } from "../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import { Weave } from "../inkjs/compiler/Parser/ParsedHierarchy/Weave";
import {
  isLoopInternal,
  loopExitOf,
  loopOf,
} from "../compiler/lower/memo/statementShape";
import { parsedChildren } from "../compiler/lower/weave/parsedChildren";
import { NUMBERED_SYNTHETIC_NAME } from "./ProgramSymbols";

const inFunctionBody = (obj: ParsedObject): boolean =>
  !!(ClosestFlowBase(obj) as FlowBase | null)?.isFunction;

export const holdsWhatTheStoryWalks = (
  obj: ParsedObject,
  except?: ReadonlySet<ParsedObject>,
  held?: (obj: ParsedObject) => boolean,
): boolean => {
  if (except?.has(obj)) {
    return false;
  }
  if (held?.(obj)) {
    return parsedChildren(obj).some((child) => holdsWhatTheStoryWalks(child, except, held));
  }
  if (
    obj instanceof FlowBase ||
    obj instanceof VariableAssignment ||
    obj instanceof ConstantDeclaration ||
    obj instanceof ExternalDeclaration ||
    obj instanceof StructDefinition ||
    ((obj instanceof ReturnType || obj instanceof MultiReturnType) && !inFunctionBody(obj)) ||
    ((obj instanceof Gather || obj instanceof Choice) && obj.identifier?.name != null) ||
    (obj instanceof DivertTarget && obj.isFunctionValue) ||
    globalsTableWrite(obj) !== null ||
    detachedGlobalsTableWrites(obj).length > 0
  ) {
    return true;
  }
  return parsedChildren(obj).some((child) => holdsWhatTheStoryWalks(child, except, held));
};

export const heldPartsOf = (
  objects: readonly ParsedObject[],
): ((obj: ParsedObject) => boolean) => {
  const first = objects[0];
  if (first && loopOf.has(first)) {
    return isLoopInternal;
  }
  if (objects.length === 1 && first instanceof Weave && first.isChooseBlock) {
    return (obj) => obj instanceof Choice || obj instanceof Gather;
  }
  return () => false;
};

export const ownNumberedNames = (
  objects: readonly ParsedObject[],
  nested: ReadonlySet<ParsedObject> | undefined,
): Set<string> => {
  const out = new Set<string>();
  const visit = (obj: ParsedObject) => {
    if (nested?.has(obj)) {
      return;
    }
    if (isLoopInternal(obj) || loopExitOf.has(obj)) {
      const name =
        obj instanceof Gather
          ? obj.name
          : obj instanceof VariableAssignment
            ? obj.variableName
            : obj instanceof Divert
              ? (obj.pathIdentifiers?.[0]?.name ?? null)
              : null;
      if (name && NUMBERED_SYNTHETIC_NAME.test(name)) {
        out.add(name);
      }
    }
    parsedChildren(obj).forEach(visit);
  };
  objects.forEach(visit);
  return out;
};
