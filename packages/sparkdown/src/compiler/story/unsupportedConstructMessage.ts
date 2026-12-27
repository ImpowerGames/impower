import { CHOICE_OUTSIDE_CHOOSE_MESSAGE } from "../diagnostics/compilerDiagnostics";

export const FUNCTION_DIVERT = "a divert to a function";
export const FLOW_CALL = "a call of a scene, a branch or a label";
export const COUNT_WITHOUT_TARGET = "a count with no target";
export const VARIABLE_TARGET = "an arrow before a variable";
export const LABEL_CLASH = "a label named as another";

export const REPORTED_WHERE_WRITTEN: ReadonlySet<string> = new Set([
  FUNCTION_DIVERT,
  FLOW_CALL,
  COUNT_WITHOUT_TARGET,
  VARIABLE_TARGET,
]);

export type FlowCallPlace = "statement" | "line" | "handler" | "value";

export const functionDivertMessage = (name: string): string =>
  `A function can't be diverted to: call \`${name}\` instead, as \`& ${name}()\` on a line of its own or \`{${name}()}\` in a line.`;

export const flowCallMessage = ({
  name,
  kind,
  place,
  takesArguments,
}: {
  name: string;
  kind: string;
  place: FlowCallPlace;
  takesArguments: boolean;
}): string => {
  const mistake = `\`${name}\` is a ${kind}, not a function`;
  const divert = `\`-> ${name}${takesArguments ? "(…)" : ""}\` on a line of its own`;
  switch (place) {
    case "statement":
      return `${mistake}: go to it with ${divert}.`;
    case "line":
      return `${mistake}, so it gives back no value to show in a line. Go to it with ${divert}.`;
    case "handler":
      return `${mistake}, so a handler can't call it.`;
    case "value":
      return `${mistake}: it can't be called and gives back no value.`;
  }
};

export const unsupportedConstructMessage = (construct: string): string => {
  switch (construct) {
    case "Choice":
      return CHOICE_OUTSIDE_CHOOSE_MESSAGE;
    case "external":
    case "ExternalDeclaration":
      return "`external` functions are not supported: write the function in Sparkdown.";
    case FUNCTION_DIVERT:
      return "A function can't be diverted to: call it instead, as `& name()` on a line of its own or `{name()}` in a line.";
    case FLOW_CALL:
      return "A scene, a branch or a label is not a function: it can't be called and gives back no value.";
    case "list":
      return "The `LIST` type is not supported: use a table.";
    case LABEL_CLASH:
      return "This label has the same name as a branch or another label here: give one of them another name.";
    case "a break or continue inside a choice's body":
      return "A `break` or `continue` can't stand in a choice's body when the loop offers the choice: the loop has ended by the time the player picks it.";
    case "a label between choices an if gates":
      return "A label can't stand between two choices inside a block of a `choose`.";
    default:
      return "This statement cannot be compiled as it is written.";
  }
};
