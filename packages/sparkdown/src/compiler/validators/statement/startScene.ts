import { START_FLOW_NAME } from "../../../program/ProgramSymbols";
import { NO_START_SCENE_CODE } from "../../types/DiagnosticCode";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { diagnosticMarkup } from "../../utils/diagnosticMarkup";
import { NO_START_SCENE_MESSAGE } from "../../utils/startScene";
import type { DerivedTable, ProjectItem, ProjectReadView, StatementValidator } from "../contracts";
import { SCENE_LOCATIONS } from "../inputTables";

export const SCENE_DECLARED: DerivedTable<string, boolean> = {
  name: "sceneDeclared",
  compute: (name, read) => read.get(SCENE_LOCATIONS, name) !== undefined,
};

export const playRefusalIn = (read: ProjectReadView): string | undefined =>
  read.get(SCENE_DECLARED, START_FLOW_NAME) ? undefined : NO_START_SCENE_MESSAGE;

export const START_SCENE: StatementValidator<ProjectItem> = {
  name: "start-scene",
  items: "project",
  check({ from, to }, read) {
    const refusal = playRefusalIn(read);
    if (refusal === undefined) return [];
    return [
      {
        kind: "diagnostic",
        from,
        to,
        code: NO_START_SCENE_CODE,
        severity: DiagnosticSeverity.Error,
        message: diagnosticMarkup(refusal),
      },
    ];
  },
};
