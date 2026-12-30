import { report, type Reported } from "../diagnostics/defineDiagnostics.ts";
import choiceDiagnostics from "../lower/lowerers/lowerChoice.diagnostics.ts";
import diagnostics from "./unsupportedConstructMessage.diagnostics.ts";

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

export const functionDivert = (name: string): Reported => report(diagnostics["divert-to-function"], { name });

export const flowCall = ({
  name,
  kind,
  place,
  takesArguments,
}: {
  name: string;
  kind: string;
  place: FlowCallPlace;
  takesArguments: boolean;
}): Reported => {
  const divert = `-> ${name}${takesArguments ? "(…)" : ""}`;
  switch (place) {
    case "statement":
      return report(diagnostics["flow-called-as-statement"], { name, kind, divert });
    case "line":
      return report(diagnostics["flow-called-in-line"], { name, kind, divert });
    case "handler":
      return report(diagnostics["flow-called-in-handler"], { name, kind });
    case "value":
      return report(diagnostics["flow-called-as-value"], { name, kind });
  }
};

export const unsupportedConstruct = (construct: string): Reported => {
  switch (construct) {
    case "Choice":
      return report(choiceDiagnostics["choice-outside-choose"]);
    case "external":
    case "ExternalDeclaration":
      return report(diagnostics["unsupported-external"]);
    case FUNCTION_DIVERT:
      return report(diagnostics["divert-to-unnamed-function"]);
    case FLOW_CALL:
      return report(diagnostics["unnamed-flow-call"]);
    case "list":
      return report(diagnostics["unsupported-list-type"]);
    case LABEL_CLASH:
      return report(diagnostics["clashing-label"]);
    case "a break or continue inside a choice's body":
      return report(diagnostics["exit-from-choice-body"]);
    default:
      return report(diagnostics["unsupported-statement"]);
  }
};

export const unsupportedConstructMessage = (construct: string): string => unsupportedConstruct(construct).message.value;
