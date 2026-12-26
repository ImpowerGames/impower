import { unresolvedVariable } from "../../../../../compiler/types/diagnosticTypes";
import {
  isStdLibConstantName,
  isStdLibFunctionName,
  isStdLibNamespaceName,
} from "../../../../../program/stdlib/StdLibSignatures";
import { VARARGS_LOCAL_NAME } from "../../../../../program/ProgramSymbols";
import { Identifier } from "../Identifier";
import type { ParsedObject } from "../Object";
import { Path } from "../Path";
import type { Story } from "../Story";
import { GLOBALS_TABLE_NAME } from "./VariableReference";

const isLibraryName = (name: string): boolean =>
  name === GLOBALS_TABLE_NAME ||
  isStdLibFunctionName(name) ||
  isStdLibConstantName(name) ||
  isStdLibNamespaceName(name);

const isDeclaredAt = (name: string, capture: ParsedObject, story: Story): boolean =>
  story.constants.has(name) ||
  story.ResolveVariableWithName(name, capture).found ||
  new Path([new Identifier(name)]).ResolveFromContext(capture) !== null ||
  story.IsExternal(name) ||
  story.MayAssignGlobally(name);

export function reportUndeclaredCapture(
  name: string,
  writtenAt: readonly Identifier[],
  capture: ParsedObject,
  story: Story,
): void {
  if (writtenAt.length === 0 || name === VARARGS_LOCAL_NAME || isLibraryName(name) || isDeclaredAt(name, capture, story)) return;
  const { message, detail } = unresolvedVariable(name);
  for (const place of writtenAt) capture.Error(message, place, true, capture, detail);
}
