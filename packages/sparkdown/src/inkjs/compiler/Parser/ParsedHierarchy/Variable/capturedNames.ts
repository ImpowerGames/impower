import { unresolvedVariable } from "../../../../../compiler/diagnostics/unresolvedNames";
import {
  isStdLibConstantName,
  isStdLibFunctionName,
  isStdLibNamespaceName,
} from "../../../../../program/stdlib/StdLibSignatures";
import { flowCallMessage } from "../../../../../compiler/story/unsupportedConstructMessage";
import { VARARGS_LOCAL_NAME } from "../../../../../program/ProgramSymbols";
import { asOrNull } from "../../../../../compiler/types/TypeAssertion";
import { FlowBase } from "../Flow/FlowBase";
import { Identifier } from "../Identifier";
import type { ParsedObject } from "../Object";
import { Path } from "../Path";
import type { Story } from "../Story";
import { GLOBALS_TABLE_NAME } from "./VariableReference";

export class CapturePlace extends Identifier {
  constructor(
    name: string,
    readonly isCallee: boolean,
    readonly isTypeChecked: boolean,
  ) {
    super(name);
  }
}

const isLibraryName = (name: string): boolean =>
  name === GLOBALS_TABLE_NAME ||
  isStdLibFunctionName(name) ||
  isStdLibConstantName(name) ||
  isStdLibNamespaceName(name);

const mayHoldValueAt = (name: string, capture: ParsedObject, story: Story, place: string): boolean =>
  story.constants.has(name) ||
  story.ResolveVariableWithName(name, capture, place).found ||
  story.IsExternal(name) ||
  story.MayAssignGlobally(name);

export function reportCapture(
  name: string,
  writtenAt: readonly CapturePlace[],
  capture: ParsedObject,
  story: Story,
  place: string,
): void {
  if (writtenAt.length === 0 || name === VARARGS_LOCAL_NAME || isLibraryName(name) || mayHoldValueAt(name, capture, story, place)) return;
  const found = new Path([new Identifier(name)]).ResolveFromContext(capture);
  if (!found) {
    const { message, isWarning, detail } = unresolvedVariable(name);
    for (const place of writtenAt) if (!place.isTypeChecked) capture.Error(message, place, isWarning, capture, detail);
    return;
  }
  const flow = asOrNull(found, FlowBase);
  if (flow?.isFunction) return;
  const message = flowCallMessage({
    name,
    kind: flow?.authoredKind ?? "label",
    place: "value",
    takesArguments: false,
  });
  for (const place of writtenAt) if (place.isCallee) capture.Error(message, place);
}
