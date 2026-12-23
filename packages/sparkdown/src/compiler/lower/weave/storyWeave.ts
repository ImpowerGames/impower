import { Choice } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Choice";
import { ConstantDeclaration } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Declaration/ConstantDeclaration";
import { ExternalDeclaration } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Declaration/ExternalDeclaration";
import { FlowBase } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Flow/FlowBase";
import { Gather } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Gather/Gather";
import { Knot } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Knot";
import { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { Statement } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Statement";
import { Stitch } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Stitch";
import { StorePropertyAssignment } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/StorePropertyAssignment";
import { VariableAssignment } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import { Weave } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Weave";

export const isClosedFunctionFlow = (obj: unknown): boolean =>
  obj instanceof FlowBase && obj.isFunction && obj._bodyClosed;

export const lastStoryEntry = <T>(content: readonly T[]): T | undefined => {
  for (let i = content.length - 1; i >= 0; i--) {
    if (!isClosedFunctionFlow(content[i])) {
      return content[i];
    }
  }
  return undefined;
};

export const closestWeave = (content: readonly ParsedObject[]): Weave | undefined => {
  const last = lastStoryEntry(content);
  if (last instanceof Weave) {
    return lastStoryEntry(last.content) instanceof Weave ? closestWeave(last.content) : last;
  }
  return last instanceof Stitch || last instanceof Knot ? closestWeave(last.content) : undefined;
};

export const assemblyWeave = (weave: Weave): Weave => {
  const copy = new Weave(withAssemblyWeaves(weave.content), weave.baseIndentIndex);
  copy.debugMetadata = weave.ownDebugMetadata;
  copy.isChooseBlock = weave.isChooseBlock;
  copy.isPreambleChoose = weave.isPreambleChoose;
  copy.assembledFrom = weave;
  return copy;
};

const withAssemblyWeaves = (content: ParsedObject[]): ParsedObject[] => {
  const last = content.at(-1);
  return last instanceof Weave ? [...content.slice(0, -1), assemblyWeave(last)] : content;
};

export const placedContent = (weave: Weave, uuid: string | undefined): ParsedObject[] => {
  const first = weave.content[0];
  return uuid && !(first instanceof Choice || first instanceof Gather)
    ? [new Statement(uuid, weave.content)]
    : withAssemblyWeaves(weave.content);
};

export const addToWeave = (weave: Weave, content: ParsedObject[]): void => {
  const last = weave.content.at(-1);
  if (last instanceof Weave && last.content.length === 0) {
    weave.content.pop();
  }
  weave.AddContent(content);
};

const isHoistedDeclaration = (obj: ParsedObject): boolean =>
  (obj instanceof VariableAssignment && obj.isGlobalDeclaration) ||
  obj instanceof ConstantDeclaration ||
  obj instanceof ExternalDeclaration;

export const onlyDeclares = (content: readonly ParsedObject[] | undefined): boolean =>
  (content ?? []).every(
    (obj) =>
      obj instanceof FlowBase ||
      isHoistedDeclaration(obj) ||
      (obj instanceof StorePropertyAssignment && obj.definesFunction) ||
      (obj instanceof Weave && onlyDeclares(obj.content)),
  );

export const refusedAtTopLevel = (declares: boolean | undefined, content: readonly ParsedObject[] | undefined): boolean =>
  declares === false || (declares === true && !onlyDeclares(content));
