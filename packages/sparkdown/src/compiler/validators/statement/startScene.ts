import { START_FLOW_NAME } from "../../../program/ProgramSymbols";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import type { DerivedTable, ProjectItem, ProjectReadView, StatementValidator } from "../contracts";
import { SCENE_LOCATIONS } from "../inputTables";
import { validationDiagnostic } from "../syntax/validationOutcome";
import diagnostics from "./startScene.diagnostics.ts";

export const SCENE_DECLARED: DerivedTable<string, boolean> = {
  name: "sceneDeclared",
  compute: (name, read) => read.get(SCENE_LOCATIONS, name) !== undefined,
};

const PLAY_REFUSAL = diagnostics["no-start-scene"].text.replaceAll("`", "");

export const playRefusalIn = (read: ProjectReadView): string | undefined =>
  read.get(SCENE_DECLARED, START_FLOW_NAME) ? undefined : PLAY_REFUSAL;

export const START_SCENE: StatementValidator<ProjectItem> = {
  name: "start-scene",
  items: "project",
  check({ from, to }, read) {
    return playRefusalIn(read) === undefined ? [] : [validationDiagnostic(report(diagnostics["no-start-scene"]), from, to)];
  },
};
