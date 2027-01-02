import { PartObject } from "../compiler/lower/display/partObjects";
import { alternatorSourceOf } from "../compiler/lower/memo/statementShape";
import type { Choice } from "../inkjs/compiler/Parser/ParsedHierarchy/Choice";
import { ChoiceStartValue } from "../inkjs/compiler/Parser/ParsedHierarchy/ChoiceStartValue";
import { FunctionCall } from "../inkjs/compiler/Parser/ParsedHierarchy/FunctionCall";
import type { ParsedObject } from "../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { Sequence } from "../inkjs/compiler/Parser/ParsedHierarchy/Sequence/Sequence";
import { Text } from "../inkjs/compiler/Parser/ParsedHierarchy/Text";
import { NUMBERED_SYNTHETIC_NAMES } from "./ProgramSymbols";

export const choiceFingerprint = (
  choice: Choice,
  fingerprintOf?: (from: number, to: number) => string,
): string => {
  const range = alternatorSourceOf.get(choice);
  if (range && fingerprintOf) {
    return `choice|${fingerprintOf(range.from, range.to)}`;
  }
  const text = (list: ParsedObject): string =>
    list.content
      .map((obj): string =>
        obj instanceof ChoiceStartValue ? text(obj) : obj instanceof Text ? obj.text : obj instanceof PartObject ? `Run:${JSON.stringify(obj.part)}` : obj.typeName,
      )
      .join("");
  return `choice|${text(choice.startContent)}[${text(choice.choiceOnlyContent)}]`;
};

export const numberGeneratedNames = (text: string): string => {
  const generated = new Map<string, number>();
  return text.replace(NUMBERED_SYNTHETIC_NAMES, (name) => {
    if (!generated.has(name)) {
      generated.set(name, generated.size);
    }
    return `__synth#${generated.get(name)}`;
  });
};

export const alternatorFingerprint = (
  sequence: Sequence,
  fingerprintOf?: (from: number, to: number) => string,
): string => {
  const range = alternatorSourceOf.get(sequence);
  if (range && fingerprintOf) {
    return `${sequence.sequenceType}|${fingerprintOf(range.from, range.to)}`;
  }
  const arms = (seq: Sequence): string =>
    `${seq.sequenceType}|${seq.sequenceElements.map(text).join("|")}`;
  const text = (obj: ParsedObject): string => {
    if (obj instanceof Text) {
      return obj.text;
    }
    if (obj instanceof Sequence) {
      return `Sequence(${arms(obj)})`;
    }
    if (obj instanceof PartObject) {
      return `Run:${JSON.stringify(obj.part)}`;
    }
    const children = obj instanceof FunctionCall ? obj.args : (obj.content ?? []);
    const own = `${obj.typeName}:${String(obj)}`;
    return children.length > 0 ? `${own}(${children.map(text).join("")})` : own;
  };
  return numberGeneratedNames(arms(sequence));
};
